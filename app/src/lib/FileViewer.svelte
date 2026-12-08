<script lang="ts">
  // Full-screen viewer for a picture, PDF or Markdown file. The PDF and
  // Markdown code loads only when such a file is opened.
  import { onDestroy, onMount } from "svelte";
  import type { FileRecord } from "./storage.ts";
  import { MARKDOWN_PREVIEW_MAX, formatBytes, type PreviewKind } from "./previews.ts";
  import { modalFocus } from "./focus.ts";
  import Icon from "./Icon.svelte";
  import PdfView from "./PdfView.svelte";

  let {
    file,
    blob,
    kind,
    ondownload,
    onclose,
  }: {
    file: FileRecord;
    blob: Blob;
    kind: "image" | "pdf" | "markdown";
    ondownload: (id: string) => void;
    onclose: () => void;
  } = $props();

  let imageUrl = $state<string | null>(null);
  let markdown = $state<string | null>(null);
  let problem = $state("");

  onMount(() => {
    if (kind === "image") imageUrl = URL.createObjectURL(blob);
    if (kind === "markdown") void loadMarkdown();
  });

  onDestroy(() => {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
  });

  async function loadMarkdown(): Promise<void> {
    if (blob.size > MARKDOWN_PREVIEW_MAX) {
      problem = "This file is too large to show here. Save it to open it in another app.";
      return;
    }
    try {
      const [{ renderMarkdown }, text] = await Promise.all([import("./markdown.ts"), blob.text()]);
      markdown = renderMarkdown(text);
    } catch {
      problem = "This file could not be shown here. Save it to open it in another app.";
    }
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      onclose();
    }
  }

  const label: Record<PreviewKind, string> = { image: "Picture", pdf: "PDF", markdown: "Markdown", video: "Video", audio: "Audio" };
</script>

<svelte:window onkeydown={keydown} />

<div class="fixed inset-0 z-50 grid animate-fade place-items-center bg-black/70 backdrop-blur-sm sm:p-6" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) onclose(); }}>
  <div
    class="flex h-dvh w-full flex-col overflow-hidden bg-surface-1 shadow-2xl sm:h-[min(56rem,92dvh)] sm:max-w-4xl sm:rounded-card sm:border sm:border-line-strong"
    role="dialog"
    aria-modal="true"
    aria-label={`${label[kind]}: ${file.name}`}
    tabindex="-1"
    use:modalFocus
  >
    <header class="flex items-center gap-3 border-b border-line px-3 py-2">
      <div class="min-w-0 flex-1">
        <div class="truncate text-sm font-semibold" title={file.name}>{file.name}</div>
        <div class="text-xs text-ink-faint">{label[kind]} · {formatBytes(file.size)}</div>
      </div>
      <button
        type="button"
        class="flex items-center gap-1.5 rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-medium hover:bg-surface-3"
        onclick={() => ondownload(file.id)}
      >
        <span class="text-hue-blue"><Icon name="download" size={14} /></span> Save
      </button>
      <button
        type="button"
        class="grid size-9 place-items-center rounded-lg text-ink-dim hover:bg-surface-2 hover:text-ink"
        aria-label="Close viewer"
        onclick={onclose}
      >
        <Icon name="x" size={18} />
      </button>
    </header>

    <div class="min-h-0 flex-1">
      {#if kind === "image"}
        <div class="grid h-full place-items-center overflow-auto bg-black/90 p-2">
          {#if imageUrl}
            <img src={imageUrl} alt={file.name} class="max-h-full max-w-full object-contain" draggable="false" />
          {/if}
        </div>
      {:else if kind === "pdf"}
        <PdfView {blob} name={file.name} />
      {:else if problem}
        <p class="mx-auto mt-10 max-w-sm px-4 text-center text-sm text-ink-dim" role="alert">{problem}</p>
      {:else if markdown === null}
        <p class="mt-10 text-center text-sm text-ink-dim">Opening…</p>
      {:else}
        <div class="h-full overflow-auto">
          <article class="md-body mx-auto max-w-3xl px-5 py-6">
            <!-- Sanitized by renderMarkdown (marked + DOMPurify). -->
            {@html markdown}
          </article>
        </div>
      {/if}
    </div>
  </div>
</div>
