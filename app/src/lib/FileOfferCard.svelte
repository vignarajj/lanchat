<script lang="ts">
  // Non-blocking incoming-file prompt. The offer also shows inline in the
  // chat; this card makes sure it is seen from any tab without trapping focus.
  import Icon from "./Icon.svelte";

  type Entry = { id: string; name: string; size: number };

  let { files, refused, from, onaccept, ondecline }: {
    files: Entry[];
    /** Files in the same batch that this device cannot take. */
    refused: (Entry & { reason: string })[];
    from: string;
    onaccept: () => void;
    ondecline: () => void;
  } = $props();

  const total = $derived(files.reduce((sum, file) => sum + file.size, 0));
  const what = $derived(files.length === 1 ? "a file" : `${files.length} files`);

  function bytes(size: number): string {
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KiB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MiB`;
  }
</script>

<div
  class="floating fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 mx-auto max-w-sm animate-rise p-4 md:inset-x-auto md:right-6 md:bottom-6"
  role="region"
  aria-live="assertive"
  aria-label="Incoming file"
>
  <div class="flex items-start gap-3">
    <span class="chip size-11"><Icon name="file" size={22} /></span>
    <div class="min-w-0 flex-1">
      <p class="text-xs font-medium text-ink-dim">{from ? `${from} wants to send you ${what}` : "Incoming files"}</p>
      <p class="mt-0.5 font-semibold">{bytes(total)}</p>
    </div>
  </div>
  <ul class="mt-3 max-h-44 overflow-y-auto text-sm">
    {#each files as file (file.id)}
      <li class="flex items-baseline gap-3 py-1">
        <span class="min-w-0 flex-1 truncate" title={file.name}>{file.name}</span>
        <span class="shrink-0 text-xs text-ink-dim">{bytes(file.size)}</span>
      </li>
    {/each}
    {#each refused as file (file.id)}
      <li class="py-1 text-ink-dim">
        <span class="block truncate line-through" title={file.name}>{file.name}</span>
        <span class="text-xs">{bytes(file.size)} · {file.reason}</span>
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
