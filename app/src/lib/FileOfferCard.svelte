<script lang="ts">
  // Non-blocking incoming-file prompt. The offer also shows inline in the
  // chat; this card makes sure it is seen from any tab without trapping focus.
  import Icon from "./Icon.svelte";
  import { offerHeadline, timeLeft } from "./offer-alert.ts";
  import { formatBytes } from "./previews.ts";

  type Entry = { id: string; name: string; size: number };

  let { files, refused, from, expiresAt, windowMs, onaccept, ondecline }: {
    files: Entry[];
    /** Files in the same batch that this device cannot take. */
    refused: (Entry & { reason: string })[];
    from: string;
    /** When the offer lapses, and how long it was open for. */
    expiresAt: number;
    windowMs: number;
    onaccept: () => void;
    ondecline: () => void;
  } = $props();

  const total = $derived(files.reduce((sum, file) => sum + file.size, 0));

  let now = $state(Date.now());
  $effect(() => {
    const tick = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(tick);
  });
  const left = $derived(Math.max(0, Math.min(windowMs, expiresAt - now)));
</script>

<div
  class="floating fixed inset-x-3 bottom-[var(--chat-foot,calc(4.75rem+env(safe-area-inset-bottom)))] z-40 mx-auto max-w-sm animate-rise p-4 md:inset-x-auto md:right-6 md:bottom-[var(--chat-foot,1.5rem)]"
  role="region"
  aria-label="Incoming file"
>
  <div class="flex items-start gap-3">
    <span class="chip size-11"><Icon name="file" size={22} /></span>
    <div class="min-w-0 flex-1">
      <p class="text-sm font-semibold" aria-live="assertive">{offerHeadline(from, files.length)}</p>
      <p class="mt-0.5 flex flex-wrap justify-between gap-x-3 text-xs tabular-nums text-ink-dim">
        <span>{formatBytes(total)}</span>
        <span>{timeLeft(left)}</span>
      </p>
    </div>
  </div>
  <div class="mt-3 h-1 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
    <div class="h-full rounded-full bg-ink-faint" style="width: {(left / windowMs) * 100}%"></div>
  </div>
  <ul class="mt-2 max-h-[min(14rem,35dvh)] overflow-y-auto text-sm">
    {#each refused as file (file.id)}
      <li class="py-1 text-ink-dim">
        <span class="block line-through [overflow-wrap:anywhere]">{file.name}</span>
        <span class="text-xs">{formatBytes(file.size)} · {file.reason}</span>
      </li>
    {/each}
    {#each files as file (file.id)}
      <li class="flex items-baseline gap-3 py-1">
        <span class="min-w-0 flex-1 [overflow-wrap:anywhere]">{file.name}</span>
        <span class="shrink-0 text-xs text-ink-dim">{formatBytes(file.size)}</span>
      </li>
    {/each}
  </ul>
  <div class="mt-3 grid grid-cols-2 gap-2">
    <button class="btn btn-secondary" onclick={ondecline}>
      <Icon name="x" size={16} /> Decline
    </button>
    <button class="btn btn-primary" onclick={onaccept}>
      <Icon name="download" size={16} /> {files.length === 1 ? "Accept" : "Accept all"}
    </button>
  </div>
</div>
