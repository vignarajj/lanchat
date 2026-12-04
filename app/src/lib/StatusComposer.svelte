<script lang="ts">
  import { STATUS_CAPTION_MAX } from "./wire.ts";
  import { modalFocus } from "./focus.ts";

  let { hasExisting, onpublish, onclose }: {
    hasExisting: boolean;
    onpublish: (file: File, caption: string) => Promise<void>;
    onclose: () => void;
  } = $props();

  let file = $state<File | null>(null);
  let preview = $state("");
  let caption = $state("");
  let error = $state("");
  let busy = $state(false);

  $effect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  });

  function pick(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    const selected = input.files?.[0] ?? null;
    error = "";
    if (preview) URL.revokeObjectURL(preview);
    preview = "";
    file = selected;
    if (selected) {
      if (selected.type !== "image/jpeg" && selected.type !== "image/png") {
        error = "Choose a JPEG or PNG photo.";
        file = null;
        return;
      }
      if (selected.size > 5 * 1024 * 1024) {
        error = "Photo must be ≤5 MiB.";
        file = null;
        return;
      }
      preview = URL.createObjectURL(selected);
    }
    input.value = "";
  }

  async function publish(): Promise<void> {
    if (!file) return;
    busy = true;
    error = "";
    try {
      await onpublish(file, caption);
      onclose();
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Escape") onclose();
  }
</script>

<svelte:window onkeydown={keydown} />

<div class="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" role="presentation">
  <div class="w-full max-w-md rounded-card bg-surface-1 p-5 shadow-xl" use:modalFocus role="dialog" aria-modal="true" aria-labelledby="status-title">
    <h2 id="status-title" class="text-lg font-semibold">{hasExisting ? "Replace your status" : "New photo status"}</h2>
    <p class="mt-1 text-xs text-ink-dim">
      Visible to connected peers in this room for 24 hours. JPEG/PNG, ≤5 MiB, compressed locally.
    </p>
    <label class="mt-4 block cursor-pointer rounded-xl border border-dashed border-line bg-surface-2 px-4 py-6 text-center text-sm hover:bg-line">
      {#if preview}
        <img src={preview} alt="Status preview" class="mx-auto max-h-56 rounded-lg object-contain" />
      {:else}
        <span>Choose a photo</span>
      {/if}
      <input type="file" accept="image/jpeg,image/png" class="hidden" onchange={pick} />
    </label>
    <label class="mt-3 block text-xs text-ink-dim" for="status-caption">Caption (optional)</label>
    <input
      id="status-caption"
      class="mt-1 w-full rounded-lg bg-surface-2 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-accent"
      maxlength={STATUS_CAPTION_MAX}
      placeholder="What's happening?"
      bind:value={caption}
    />
    <div class="mt-1 text-right text-[11px] text-ink-dim">{[...caption].length}/{STATUS_CAPTION_MAX}</div>
    {#if error}<p class="mt-2 text-xs text-bad">{error}</p>{/if}
    <div class="mt-4 flex justify-end gap-2">
      <button class="rounded-lg bg-surface-2 px-4 py-2 text-sm hover:bg-line" onclick={onclose}>Cancel</button>
      <button
        class="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-ink disabled:opacity-40"
        disabled={!file || busy}
        onclick={publish}
      >
        {busy ? "Publishing…" : hasExisting ? "Replace" : "Publish"}
      </button>
    </div>
  </div>
</div>