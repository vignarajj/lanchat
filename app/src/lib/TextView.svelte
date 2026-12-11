<script lang="ts">
  // A text, code, log or diff file with line numbers, inside FileViewer.
  import { onMount } from "svelte";
  import { diffLine, looksLikeDiff, readTextPreview, type TextPreview } from "./text-preview.ts";
  import Icon from "./Icon.svelte";
  import { highlight, HIGHLIGHT_FILE_MAX, languageForName, tokenLines } from "./highlight.ts";

  let { blob, name }: { blob: Blob; name: string } = $props();

  let shown = $state.raw<TextPreview | null>(null);
  let wrap = $state(true);
  let copied = $state("");

  const diff = $derived(shown?.ok === true && looksLikeDiff(name, shown.text));
  /** Diffs are tinted by line instead. */
  const tokens = $derived.by(() => {
    const lang = languageForName(name);
    if (!shown?.ok || diff || !lang || shown.text.length > HIGHLIGHT_FILE_MAX) return null;
    return tokenLines(highlight(shown.lines.join("\n"), lang));
  });

  onMount(() => {
    void readTextPreview(blob).then(
      (result) => (shown = result),
      () => (shown = { ok: false, problem: "This file could not be read. Save it to open it in another app." }),
    );
  });

  async function copy(): Promise<void> {
    if (!shown?.ok) return;
    try {
      await navigator.clipboard.writeText(shown.text);
      copied = "Copied";
    } catch {
      copied = "Can’t copy";
    }
    setTimeout(() => (copied = ""), 1_500);
  }
</script>

{#if shown === null}
  <p class="mt-10 text-center text-sm text-ink-dim">Opening…</p>
{:else if !shown.ok}
  <p class="mx-auto mt-10 max-w-sm px-4 text-center text-sm text-ink-dim" role="alert">{shown.problem}</p>
{:else}
  <div class="flex h-full flex-col">
    <div class="flex items-center gap-2 border-b border-line px-3 py-1.5">
      <span class="mr-auto text-xs text-ink-faint">
        {shown.total} {shown.total === 1 ? "line" : "lines"}{#if shown.total > shown.lines.length}, first {shown.lines.length} shown{/if}
      </span>
      <button type="button" class="btn btn-ghost btn-sm" aria-pressed={wrap} onclick={() => (wrap = !wrap)}>
        {#if wrap}<Icon name="check" size={14} />{/if} Wrap
      </button>
      <button type="button" class="btn btn-secondary btn-sm" onclick={copy}>
        <Icon name="copy" size={14} /> {copied || "Copy all"}
      </button>
    </div>
    <div class="min-h-0 flex-1 overflow-auto py-2">
      <div class="text-lines {wrap ? 'text-wrap-lines' : ''}">
        {#each shown.lines as line, index (index)}
          {@const mark = diff ? diffLine(line) : ""}
          <div class="text-line {mark ? `diff-${mark}` : ''}" data-n={index + 1}><span>{#if tokens}{#each tokens[index] ?? [] as token, at (at)}<span class={token.kind ? `tok-${token.kind}` : undefined}>{token.text}</span>{/each}{:else}{line}{/if}</span></div>
        {/each}
      </div>
    </div>
  </div>
{/if}
