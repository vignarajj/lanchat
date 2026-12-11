<script lang="ts">
  // "Explain" for an error, log or piece of code, with a model on this device
  // only (AiService refuses anything else). The answer is shown here and never
  // sent to the chat.
  import { onMount } from "svelte";
  import type { AiService } from "./ai-service.ts";
  import { AiError, DRAFT_MAX_CHARS } from "./ai-client.ts";
  import Icon from "./Icon.svelte";

  let { ai, text, onclose }: { ai: AiService; text: string; onclose: () => void } = $props();

  let phase = $state<"running" | "done" | "error">("running");
  let output = $state("");
  let failure = $state("");
  let controller: AbortController | null = null;
  let root = $state<HTMLElement | null>(null);

  const cut = $derived(text.length > DRAFT_MAX_CHARS);

  async function run(): Promise<void> {
    controller?.abort();
    controller = new AbortController();
    const signal = controller.signal;
    phase = "running";
    output = "";
    // Let a request that was just cancelled finish letting go of the model.
    await new Promise((resolve) => setTimeout(resolve));
    if (signal.aborted) return;
    try {
      const result = await ai.explain(text, { signal, onDelta: (piece) => (output += piece) });
      output = result.text;
      phase = "done";
    } catch (error) {
      if (signal.aborted) return;
      failure = error instanceof AiError ? error.message : "Something went wrong with the model.";
      phase = "error";
    }
  }

  onMount(() => {
    root?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    void run();
    return () => controller?.abort();
  });

  function keydown(event: KeyboardEvent): void {
    if (event.key !== "Escape") return;
    event.preventDefault();
    onclose();
  }
</script>

<!-- Escape closes it; the region itself is not interactive. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section bind:this={root} class="card mb-2 space-y-2.5 bg-surface-1 p-3" aria-label="Explanation" onkeydown={keydown}>
  <div class="flex items-center gap-2">
    <Icon name="sparkles" size={16} />
    <h3 class="flex-1 text-sm font-semibold">Explain</h3>
    <span class="tag text-good">Local</span>
    <button type="button" class="icon-btn size-7" aria-label="Close" onclick={onclose}>
      <Icon name="x" size={15} />
    </button>
  </div>
  {#if cut}
    <p class="text-xs text-warn">Long text: only the last {DRAFT_MAX_CHARS.toLocaleString()} characters are read.</p>
  {/if}
  {#if phase === "error"}
    <p class="flex items-start gap-1.5 text-xs text-warn" role="alert">
      <span class="mt-0.5"><Icon name="info" size={14} /></span>{failure}
    </p>
    <button type="button" class="btn btn-secondary btn-sm" onclick={run}>Try again</button>
  {:else}
    <div class="max-h-[30dvh] min-h-10 overflow-y-auto rounded-control bg-surface-0 px-3 py-2 text-sm break-words whitespace-pre-wrap" aria-live="polite">
      {output}{#if phase === "running" && output === ""}<span class="text-ink-faint">Waiting for the model…</span>{/if}
    </div>
    <p class="text-[11px] text-ink-faint">A model on this device wrote this. It can be wrong. It is not sent to the chat.</p>
  {/if}
</section>
