<script lang="ts">
  // Developer tools above the message box. Everything runs in the page; closing
  // the panel forgets what was typed.
  import { onMount, untrack } from "svelte";
  import { asCodeBlock, runTool, TOOLS, type Tool, type ToolResult } from "./devtools.ts";
  import Icon from "./Icon.svelte";

  let {
    draft,
    onput,
    onclose,
    onexplain,
  }: {
    /** The message box text when the panel opened, to start from. */
    draft: string;
    /** Put a result in the message box; `replace` when it came from the draft. */
    onput: (text: string, replace: boolean) => void;
    onclose: () => void;
    /** Ask a model on this device about the input; absent when there is none. */
    onexplain?: (text: string) => void;
  } = $props();

  const chip = "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium transition hover:border-ink disabled:opacity-40";
  const started = untrack(() => draft);
  let input = $state(started);
  let tool = $state.raw<Tool | null>(null);
  let result = $state.raw<ToolResult | null>(null);
  let copied = $state("");
  let box = $state<HTMLTextAreaElement | null>(null);

  onMount(() => box?.focus({ preventScroll: true }));

  function run(next: Tool): void {
    tool = next;
    result = runTool(next.id, input);
    copied = "";
  }

  async function copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      copied = "Copied";
    } catch {
      copied = "Can’t copy";
    }
    setTimeout(() => (copied = ""), 1_500);
  }

  function put(output: string): void {
    onput(asCodeBlock(output, tool?.lang ?? ""), input === started);
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key !== "Escape") return;
    event.preventDefault();
    onclose();
  }
</script>

<!-- Escape closes it; the region itself is not interactive. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="card mb-2 flex max-h-[calc(var(--visible-height,100dvh)*0.46)] flex-col gap-2.5 overflow-y-auto bg-surface-1 p-3" aria-label="Developer tools" onkeydown={keydown}>
  <div class="flex items-center gap-2">
    <Icon name="braces" size={16} />
    <h3 class="flex-1 text-sm font-semibold">Developer tools</h3>
    <button type="button" class="icon-btn size-7" aria-label="Close" onclick={onclose}>
      <Icon name="x" size={15} />
    </button>
  </div>
  <textarea
    bind:this={box}
    bind:value={input}
    class="field min-h-20 w-full shrink-0 resize-y [@media(max-height:700px)]:h-12 [@media(max-height:700px)]:min-h-12 py-2 font-mono text-[13px]"
    rows="3"
    spellcheck="false"
    autocapitalize="off"
    aria-label="Input"
    placeholder="Paste JSON, a token, Base64, a time…"
    oninput={() => (result = null)}
  ></textarea>
  <!-- One row to swipe on a phone, so the result has room. -->
  <div class="flex shrink-0 gap-1.5 overflow-x-auto sm:flex-wrap" role="group" aria-label="Convert">
    {#if onexplain}
      <button type="button" class="{chip} border-line-strong bg-surface-0" disabled={input.trim() === ""} onclick={() => onexplain(input)}>
        <Icon name="sparkles" size={12} /> Explain
      </button>
    {/if}
    {#each TOOLS as option (option.id)}
      <button
        type="button"
        class="{chip} {result && tool?.id === option.id ? 'border-ink bg-surface-2' : 'border-line-strong bg-surface-0'}"
        aria-pressed={result !== null && tool?.id === option.id}
        onclick={() => run(option)}
      >
        {option.label}
      </button>
    {/each}
  </div>
  {#if result && !result.ok}
    <p class="text-xs text-bad" role="alert">{result.error}</p>
  {:else if result}
    {@const output = result.output}
    <pre class="min-h-12 flex-1 overflow-auto rounded-control bg-surface-0 px-3 py-2 font-mono text-[13px] break-words whitespace-pre-wrap" aria-label="Result" aria-live="polite">{output}</pre>
    <div class="flex shrink-0 flex-wrap gap-2">
      <button type="button" class="btn btn-primary btn-sm" onclick={() => put(output)}>Put in message</button>
      <button type="button" class="btn btn-secondary btn-sm" onclick={() => copy(output)}>
        <Icon name="copy" size={14} /> {copied || "Copy"}
      </button>
    </div>
  {:else}
    <p class="text-[11px] text-ink-faint">These run on this device. Nothing is sent.</p>
  {/if}
</section>
