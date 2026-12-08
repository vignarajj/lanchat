<script lang="ts">
  // Pages of a PDF, drawn on canvases as they scroll into view. Fits the
  // width of the viewer; zoom buttons scale from there.
  import { onDestroy, onMount } from "svelte";
  import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "./pdf.ts";
  import Icon from "./Icon.svelte";

  let { blob, name }: { blob: Blob; name: string } = $props();

  const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
  let zoomIndex = $state(2);
  let pages = $state(0);
  let ratio = $state(1.414);
  let error = $state("");
  let loading = $state(true);
  let width = $state(0);
  let scroller = $state<HTMLDivElement | null>(null);

  let loadingTask: PDFDocumentLoadingTask | null = null;
  let doc: PDFDocumentProxy | null = null;
  let destroyed = false;
  let observer: IntersectionObserver | null = null;
  const drawn = new Map<number, number>(); // page → width it was drawn at
  const tasks = new Map<number, { cancel: () => void }>();
  const canvases: HTMLCanvasElement[] = [];

  const pageWidth = $derived(Math.max(120, Math.round(Math.min(width - 16, 900) * ZOOMS[zoomIndex]!)));

  onMount(() => {
    let resize: ResizeObserver | null = null;
    if (scroller) {
      width = scroller.clientWidth;
      resize = new ResizeObserver(() => {
        if (scroller) width = scroller.clientWidth;
      });
      resize.observe(scroller);
    }
    void load();
    return () => resize?.disconnect();
  });

  onDestroy(() => {
    destroyed = true;
    observer?.disconnect();
    for (const task of tasks.values()) task.cancel();
    // Destroying the loading task also frees the document and its worker.
    void loadingTask?.destroy();
  });

  async function load(): Promise<void> {
    try {
      const { openPdf } = await import("./pdf.ts");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (destroyed) return;
      loadingTask = openPdf(bytes);
      const opened = await loadingTask.promise;
      if (destroyed) return;
      doc = opened;
      const first = await opened.getPage(1);
      const view = first.getViewport({ scale: 1 });
      ratio = view.height / view.width;
      pages = opened.numPages;
    } catch (caught) {
      const kind = caught instanceof Error ? caught.name : "";
      error =
        kind === "PasswordException"
          ? "This PDF is password-protected. Save it to open it in another app."
          : "This PDF could not be opened here. Save it to open it in another app.";
    } finally {
      loading = false;
    }
  }

  // Watch the page slots once they exist.
  $effect(() => {
    if (pages === 0 || !scroller) return;
    observer?.disconnect();
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) void draw(Number((entry.target as HTMLElement).dataset["page"]));
        }
      },
      { root: scroller, rootMargin: "600px 0px" },
    );
    for (const canvas of canvases) if (canvas) observer.observe(canvas);
  });

  // Redraw visible pages when the fitted width or zoom changes.
  $effect(() => {
    const target = pageWidth;
    if (pages === 0 || !scroller) return;
    const top = scroller.scrollTop;
    const bottom = top + scroller.clientHeight + 600;
    for (const [index, canvas] of canvases.entries()) {
      if (!canvas) continue;
      const page = index + 1;
      if (drawn.get(page) === target) continue;
      if (canvas.offsetTop + canvas.offsetHeight >= top - 600 && canvas.offsetTop <= bottom) void draw(page);
    }
  });

  async function draw(page: number): Promise<void> {
    if (!doc || destroyed || page < 1 || page > pages) return;
    const target = pageWidth;
    if (drawn.get(page) === target) return;
    tasks.get(page)?.cancel();
    drawn.set(page, target);
    try {
      const pdfPage = await doc.getPage(page);
      const base = pdfPage.getViewport({ scale: 1 });
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = pdfPage.getViewport({ scale: (target / base.width) * pixelRatio });
      const canvas = canvases[page - 1];
      if (!canvas || destroyed) return;
      const scratch = document.createElement("canvas");
      scratch.width = Math.ceil(viewport.width);
      scratch.height = Math.ceil(viewport.height);
      const task = pdfPage.render({ canvas: scratch, viewport });
      tasks.set(page, task);
      await task.promise;
      tasks.delete(page);
      if (destroyed || drawn.get(page) !== target) return;
      canvas.width = scratch.width;
      canvas.height = scratch.height;
      canvas.style.width = `${target}px`;
      canvas.style.height = `${Math.round(target * (base.height / base.width))}px`;
      canvas.getContext("2d")?.drawImage(scratch, 0, 0);
      canvas.dataset["drawn"] = String(target);
    } catch (caught) {
      if (caught instanceof Error && caught.name === "RenderingCancelledException") return;
      if (drawn.get(page) === target) drawn.delete(page);
    }
  }
</script>

<div class="flex h-full min-h-0 flex-col">
  <div class="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5 text-xs text-ink-dim">
    <span>{#if pages > 0}{pages} {pages === 1 ? "page" : "pages"}{:else if loading}Opening…{/if}</span>
    <div class="flex items-center gap-1">
      <button
        type="button"
        class="grid size-8 place-items-center rounded-lg hover:bg-surface-2 disabled:opacity-40"
        aria-label="Zoom out"
        disabled={zoomIndex === 0 || pages === 0}
        onclick={() => (zoomIndex = Math.max(0, zoomIndex - 1))}
      >
        <Icon name="minus" size={16} />
      </button>
      <span class="w-12 text-center tabular-nums" aria-live="polite">{Math.round(ZOOMS[zoomIndex]! * 100)}%</span>
      <button
        type="button"
        class="grid size-8 place-items-center rounded-lg hover:bg-surface-2 disabled:opacity-40"
        aria-label="Zoom in"
        disabled={zoomIndex === ZOOMS.length - 1 || pages === 0}
        onclick={() => (zoomIndex = Math.min(ZOOMS.length - 1, zoomIndex + 1))}
      >
        <Icon name="plus" size={16} />
      </button>
    </div>
  </div>
  <div bind:this={scroller} class="min-h-0 flex-1 overflow-auto bg-surface-2 p-2" aria-label={`Pages of ${name}`} role="document">
    {#if error}
      <p class="mx-auto mt-10 max-w-sm text-center text-sm text-ink-dim" role="alert">{error}</p>
    {:else if loading}
      <p class="mt-10 flex items-center justify-center gap-2 text-sm text-ink-dim">
        <Icon name="retry" size={16} class="animate-spin [animation-duration:1.2s]" /> Opening the PDF…
      </p>
    {:else}
      <!-- w-max + mx-auto: centred when narrower than the view, and
           scrollable from the left edge when zoomed wider than it. -->
      <div class="mx-auto flex w-max flex-col gap-2">
        {#each { length: pages } as _, index (index)}
          <canvas
            bind:this={canvases[index]}
            data-page={index + 1}
            class="block shrink-0 bg-white shadow"
            style={`width:${pageWidth}px;height:${Math.round(pageWidth * ratio)}px`}
            aria-label={`Page ${index + 1}`}
          ></canvas>
        {/each}
      </div>
    {/if}
  </div>
</div>
