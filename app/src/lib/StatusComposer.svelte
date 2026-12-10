<script lang="ts">
  import { STATUS_CAPTION_MAX } from "./wire.ts";
  import { modalFocus } from "./focus.ts";
  import Icon from "./Icon.svelte";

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

  let dragging = $state(false);

  function pick(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    choose(input.files?.[0] ?? null);
    input.value = "";
  }

  function drop(event: DragEvent): void {
    event.preventDefault();
    dragging = false;
    choose(event.dataTransfer?.files?.[0] ?? null);
  }

  function choose(selected: File | null): void {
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

<div class="scrim grid animate-fade place-items-end sm:place-items-center sm:p-4" role="presentation">
  <div
    class="dialog w-full animate-rise rounded-b-none p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:max-w-md sm:rounded-card sm:p-6"
    use:modalFocus
    role="dialog"
    aria-modal="true"
    aria-labelledby="status-title"
  >
    <div class="flex items-start gap-3">
      <span class="chip size-11"><Icon name="image" size={22} /></span>
      <div class="min-w-0 flex-1">
        <h2 id="status-title" class="text-lg font-semibold tracking-tight">{hasExisting ? "Replace your status" : "New status"}</h2>
        <p class="text-xs text-ink-dim">Seen by people in this room for 24 hours.</p>
      </div>
      <button class="icon-btn size-8" onclick={onclose} aria-label="Close">
        <Icon name="x" size={18} />
      </button>
    </div>
    <label
      class="mt-5 grid min-h-44 place-items-center rounded-2xl border-2 border-dashed p-4 text-center transition outline-offset-2 has-focus-visible:outline-2 has-focus-visible:outline-ink {dragging
        ? 'border-ink bg-surface-2'
        : 'border-line-strong bg-surface-0 hover:border-ink-faint'}"
      ondragover={(e) => { e.preventDefault(); dragging = true; }}
      ondragleave={() => (dragging = false)}
      ondrop={drop}
    >
      {#if preview}
        <img src={preview} alt="Status preview" class="max-h-60 rounded-xl object-contain" />
      {:else}
        <span>
          <span class="chip mx-auto size-12 rounded-full!"><Icon name="export" size={22} /></span>
          <span class="mt-3 block text-sm font-medium">Drop a photo or <span class="underline underline-offset-4">browse</span></span>
          <span class="mt-1 block text-xs text-ink-faint">JPEG or PNG, up to 5 MiB</span>
        </span>
      {/if}
      <input type="file" accept="image/jpeg,image/png" class="sr-only" onchange={pick} />
    </label>
    <div class="mt-4 flex items-center justify-between">
      <label class="text-xs font-medium text-ink-dim" for="status-caption">Caption <span class="text-ink-faint">(optional)</span></label>
      <span class="text-[11px] text-ink-faint">{[...caption].length}/{STATUS_CAPTION_MAX}</span>
    </div>
    <input
      id="status-caption"
      class="field mt-1.5"
      maxlength={STATUS_CAPTION_MAX}
      placeholder="What's happening?"
      bind:value={caption}
    />
    {#if error}<p class="mt-2 text-xs text-bad">{error}</p>{/if}
    <div class="mt-5 grid grid-cols-2 gap-2">
      <button class="btn btn-secondary" onclick={onclose}>Cancel</button>
      <button
        class="btn btn-primary"
        disabled={!file || busy}
        onclick={publish}
      >
        {busy ? "Posting…" : hasExisting ? "Replace" : "Post"}
        {#if !busy}<Icon name="send" size={16} stroke={2.2} />{/if}
      </button>
    </div>
  </div>
</div>
