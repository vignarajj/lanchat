<script lang="ts">
  // "Improve my draft" (0.7 phase C). Sends only the person's own draft, only
  // after they pick a style (and agree, for a cloud host the first time), and
  // never sends the result to anyone: "Use this" just fills the message box.
  import { onMount } from "svelte";
  import { IMPROVE_OPTIONS, type ImproveStyle } from "./ai-assist.ts";
  import type { AiService } from "./ai-service.ts";
  import type { AiTarget } from "./ai-settings.ts";
  import { AiError } from "./ai-client.ts";
  import Icon from "./Icon.svelte";

  let {
    ai,
    draft,
    onuse,
    onclose,
    onsettings,
  }: {
    ai: AiService;
    /** The message box text right now. */
    draft: string;
    /** Put the improved text in the message box. */
    onuse: (text: string) => void;
    onclose: () => void;
    /** Open Settings → AI assist. */
    onsettings: () => void;
  } = $props();

  type Phase = "choose" | "checking" | "consent" | "running" | "done" | "error";

  let rev = $state(0);
  $effect(() => ai.subscribe(() => rev++));
  const status = $derived.by(() => {
    void rev;
    return ai.status();
  });

  let phase = $state<Phase>("choose");
  let style = $state<ImproveStyle>("grammar");
  let requested = $state(""); // the draft that was sent
  let target = $state<AiTarget | null>(null);
  let output = $state("");
  let failure = $state("");
  let controller: AbortController | null = null;
  let root = $state<HTMLElement | null>(null);

  const stale = $derived(phase === "done" && draft !== requested);

  onMount(() => {
    root?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    return () => controller?.abort();
  });

  function fail(error: unknown): void {
    if (error instanceof AiError && error.code === "cancelled") {
      phase = "choose";
      return;
    }
    failure = error instanceof AiError ? error.message : "Something went wrong with the model.";
    phase = "error";
  }

  async function pick(next: ImproveStyle): Promise<void> {
    if (draft.trim() === "") return;
    style = next;
    requested = draft;
    output = "";
    failure = "";
    controller?.abort();
    controller = new AbortController();
    const signal = controller.signal;
    phase = "checking";
    const prepared = await ai.prepare(signal);
    if (signal.aborted) return;
    if (!prepared.ok) return fail(prepared.error);
    target = prepared.target;
    if (prepared.needsConsent) {
      phase = "consent";
      return;
    }
    await run(signal);
  }

  async function run(signal: AbortSignal): Promise<void> {
    phase = "running";
    try {
      const result = await ai.improve(style, requested, {
        signal,
        onDelta: (piece) => {
          output += piece;
        },
      });
      output = result.text;
      target = result.target;
      phase = "done";
    } catch (error) {
      if (signal.aborted) {
        phase = "choose";
        return;
      }
      fail(error);
    }
  }

  async function agree(): Promise<void> {
    if (!target || !controller) return;
    ai.consent(target);
    await run(controller.signal);
  }

  function cancel(): void {
    controller?.abort();
    phase = "choose";
  }

  function keydown(event: KeyboardEvent): void {
    // Only while focus is in this panel or the message box beside it, so an
    // Escape meant for another dialog is left alone.
    const active = document.activeElement;
    const mine = root?.contains(active) || (active instanceof HTMLTextAreaElement && root?.parentElement?.contains(active));
    if (event.key === "Escape" && mine) {
      event.stopPropagation();
      controller?.abort();
      onclose();
    }
  }
</script>

<!-- Escape closes it from anywhere inside; the region itself is not interactive. -->
<svelte:window onkeydown={keydown} />
<section
  bind:this={root}
  class="mb-2 space-y-2.5 rounded-2xl border border-line bg-surface-1 p-3"
  aria-label="Improve my draft"
  data-testid="improve-panel"
>
  <div class="flex items-center gap-2">
    <span class="text-hue-violet"><Icon name="sparkles" size={16} /></span>
    <h3 class="flex-1 text-sm font-semibold">Improve my draft</h3>
    {#if target}
      <span
        class="rounded-full px-2 py-0.5 text-[11px] font-semibold {target.kind === 'local' ? 'bg-hue-green/15 text-hue-green' : 'bg-hue-amber/15 text-hue-amber'}"
        data-testid="improve-badge">{target.label}</span
      >
    {/if}
    <button type="button" class="grid size-7 place-items-center rounded-full text-ink-dim hover:bg-surface-2 hover:text-ink" aria-label="Close" onclick={() => { controller?.abort(); onclose(); }}>
      <Icon name="x" size={15} />
    </button>
  </div>

  {#if status !== "ready"}
    <p class="text-xs text-ink-dim" data-testid="improve-setup">
      {#if status === "not-allowed"}
        The address you set is not allowed on this server.
      {:else}
        Choose a model first.
      {/if}
    </p>
    <button type="button" class="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:opacity-90" onclick={onsettings}>
      Open AI settings
    </button>
  {:else if phase === "choose"}
    <div class="flex flex-wrap gap-1.5" role="group" aria-label="How to improve it">
      {#each IMPROVE_OPTIONS as option (option.id)}
        <button
          type="button"
          class="rounded-full border border-line bg-surface-0 px-3 py-1.5 text-xs font-medium transition hover:border-ink disabled:opacity-40"
          disabled={draft.trim() === ""}
          onclick={() => pick(option.id)}
        >
          {option.label}
        </button>
      {/each}
    </div>
    <p class="text-[11px] text-ink-faint">Only your message box text is sent, and only when you pick one. Nothing is sent to the chat.</p>
  {:else if phase === "checking"}
    <p class="flex items-center gap-2 text-xs text-ink-dim" role="status">
      <Icon name="retry" size={14} class="animate-spin [animation-duration:1.6s]" /> Checking the model…
    </p>
  {:else if phase === "consent" && target}
    <div class="space-y-2" role="alertdialog" aria-label="Send to a cloud model?" data-testid="improve-consent">
      <p class="text-sm">
        This sends your draft, and only your draft, to <span class="font-semibold">{target.host}</span>. That is outside this device and this network.
      </p>
      <div class="flex gap-2">
        <button type="button" class="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:opacity-90" onclick={agree}>
          Send my draft
        </button>
        <button type="button" class="rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-semibold hover:bg-surface-3" onclick={cancel}>Cancel</button>
      </div>
    </div>
  {:else if phase === "running" || phase === "done"}
    <div
      class="max-h-40 min-h-10 overflow-y-auto rounded-xl bg-surface-0 px-3 py-2 text-sm break-words whitespace-pre-wrap"
      aria-live="polite"
      data-testid="improve-output"
    >
      {output}{#if phase === "running" && output === ""}<span class="text-ink-faint">Waiting for the model…</span>{/if}
    </div>
    {#if phase === "running"}
      <button type="button" class="rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-semibold hover:bg-surface-3" onclick={cancel}>Cancel</button>
    {:else}
      {#if stale}
        <p class="text-xs text-hue-amber" role="status">Your draft changed since this was made. Try again to improve the new text.</p>
      {/if}
      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          class="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-30"
          disabled={stale}
          onclick={() => onuse(output)}
        >
          Use this
        </button>
        <button type="button" class="rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-semibold hover:bg-surface-3" onclick={() => (phase = "choose")}>
          Try another
        </button>
        <button type="button" class="rounded-lg px-3 py-1.5 text-xs text-ink-dim hover:bg-surface-2" onclick={onclose}>Discard</button>
      </div>
    {/if}
  {:else if phase === "error"}
    <p class="flex items-start gap-1.5 text-xs text-hue-amber" role="alert" data-testid="improve-error">
      <span class="mt-0.5"><Icon name="info" size={14} /></span>{failure}
    </p>
    <div class="flex gap-2">
      <button type="button" class="rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-semibold hover:bg-surface-3" onclick={() => (phase = "choose")}>Back</button>
      <button type="button" class="rounded-lg px-3 py-1.5 text-xs text-ink-dim hover:bg-surface-2" onclick={onsettings}>AI settings</button>
    </div>
  {/if}
</section>
