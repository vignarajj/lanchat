<script lang="ts">
  // Inline preview inside a file card: a picture thumbnail that opens the
  // viewer, or a video or audio player. The object URL is made once per
  // card and revoked when the card goes away, so list refreshes never
  // restart a playing video.
  import { onDestroy } from "svelte";
  import type { PreviewKind } from "./previews.ts";

  let {
    load,
    name,
    kind,
    onopen,
    onload,
  }: { load: () => Promise<Blob | undefined>; name: string; kind: PreviewKind; onopen: () => void; onload?: () => void } = $props();

  let url = $state<string | null>(null);
  let failed = $state(false);
  let media = $state<HTMLMediaElement | null>(null);

  let gone = false;

  /** Stored bytes are sealed, so they are opened only when the card comes near the screen. */
  function whenNear(node: HTMLElement) {
    const open = (): void => {
      load().then(
        (blob) => {
          if (gone || url !== null) return;
          if (blob) url = URL.createObjectURL(blob);
          else failed = true;
        },
        () => (failed = true),
      );
    };
    if (typeof IntersectionObserver === "undefined") return void open();
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      open();
    }, { rootMargin: "800px" });
    observer.observe(node);
    return { destroy: () => observer.disconnect() };
  }

  onDestroy(() => {
    gone = true;
    // A media element keeps reading its source after it leaves the page;
    // stop it first, or revoking the URL logs a failed load.
    if (media) {
      media.pause();
      media.removeAttribute("src");
      media.load();
    }
    if (url) URL.revokeObjectURL(url);
  });
</script>

{#if url && !failed}
  {#if kind === "image"}
    <button
      type="button"
      class="mt-3 block w-full overflow-hidden rounded-xl bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2"
      aria-label={`Open picture ${name}`}
      onclick={onopen}
    >
      <img src={url} alt="" class="mx-auto max-h-72 w-auto max-w-full object-contain" draggable="false" onload={() => onload?.()} onerror={() => (failed = true)} />
    </button>
  {:else if kind === "video"}
    <!-- svelte-ignore a11y_media_has_caption -->
    <video
      bind:this={media}
      src={url}
      controls
      playsinline
      preload="metadata"
      class="mt-3 max-h-72 w-full rounded-xl bg-black"
      aria-label={`Video ${name}`}
      onloadedmetadata={() => onload?.()}
      onerror={() => (failed = true)}
    ></video>
  {:else if kind === "audio"}
    <audio bind:this={media} src={url} controls preload="metadata" class="mt-3 w-full" aria-label={`Audio ${name}`} onerror={() => (failed = true)}></audio>
  {/if}
{:else if !failed && (kind === "image" || kind === "video" || kind === "audio")}
  <div class="mt-3 h-14 w-full rounded-xl bg-surface-2" aria-hidden="true" use:whenNear></div>
{:else if failed}
  <p class="mt-2 text-xs text-ink-dim">This {kind === "image" ? "picture" : kind} can’t be shown here. Save it to open it in another app.</p>
{/if}
