<script lang="ts">
  // Non-blocking incoming-file prompt. The offer also shows inline in the
  // chat; this card makes sure it is seen from any tab without trapping focus.
  import type { FileRecord } from "./storage.ts";
  import Icon from "./Icon.svelte";

  let { offer, from, onaccept, ondecline }: {
    offer: FileRecord;
    from: string;
    onaccept: (id: string) => void;
    ondecline: (id: string) => void;
  } = $props();

  function bytes(size: number): string {
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KiB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MiB`;
  }
</script>

<div
  class="fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 mx-auto max-w-sm animate-rise rounded-card border border-line-strong bg-surface-1 p-4 shadow-2xl shadow-black/30 md:inset-x-auto md:right-6 md:bottom-6"
  role="region"
  aria-live="assertive"
  aria-label="Incoming file"
>
  <div class="flex items-start gap-3">
    <span class="chip size-11 text-hue-blue"><Icon name="file" size={22} /></span>
    <div class="min-w-0 flex-1">
      <p class="text-xs font-medium text-ink-dim">{from ? `${from} wants to send you a file` : "Incoming file"}</p>
      <p class="mt-0.5 truncate font-semibold" title={offer.name}>{offer.name}</p>
      <p class="text-xs text-ink-dim">{bytes(offer.size)} · {offer.type || "file"}</p>
    </div>
  </div>
  <div class="mt-3 grid grid-cols-2 gap-2">
    <button
      class="flex items-center justify-center gap-1.5 rounded-xl bg-surface-2 px-3 py-2 text-sm font-medium transition hover:bg-surface-3"
      onclick={() => ondecline(offer.id)}
    >
      <Icon name="x" size={16} /> Decline
    </button>
    <button
      class="flex items-center justify-center gap-1.5 rounded-xl bg-solid-green px-3 py-2 text-sm font-semibold text-white transition hover:brightness-110"
      onclick={() => onaccept(offer.id)}
    >
      <Icon name="download" size={16} /> Accept
    </button>
  </div>
</div>
