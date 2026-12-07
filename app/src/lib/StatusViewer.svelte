<script lang="ts">
  import { untrack } from "svelte";
  import type { StatusRecord } from "./storage.ts";
  import { modalFocus } from "./focus.ts";
  import Icon from "./Icon.svelte";
  import Avatar from "./Avatar.svelte";

  let { statuses, startAuthorId, onclose }: {
    statuses: StatusRecord[];
    startAuthorId: string;
    onclose: () => void;
  } = $props();

  const startIndex = untrack(() => Math.max(0, statuses.findIndex((s) => s.authorId === startAuthorId)));
  let index = $state(startIndex);
  let paused = $state(false);
  let progress = $state(0);
  let now = $state(Date.now());
  let url = $state("");

  const current = $derived(statuses[index] ?? null);

  $effect(() => {
    if (statuses.length === 0) {
      onclose();
      return;
    }
    if (index >= statuses.length) index = statuses.length - 1;
  });

  $effect(() => {
    const status = current;
    if (!status) return;
    const objectUrl = URL.createObjectURL(status.blob);
    url = objectUrl;
    return () => URL.revokeObjectURL(objectUrl);
  });

  $effect(() => {
    // Reset playback when the item changes.
    void index;
    progress = 0;
  });

  $effect(() => {
    if (paused || !current) return;
    const timer = setInterval(() => {
      progress += 100 / 50;
      now = Date.now();
      if (progress >= 100) {
        if (index < statuses.length - 1) {
          index += 1;
          progress = 0;
        } else {
          onclose();
        }
      }
    }, 100);
    return () => clearInterval(timer);
  });

  function remaining(status: StatusRecord): string {
    const ms = Math.max(0, status.expiresAt - now);
    const hours = Math.floor(ms / 3_600_000);
    const minutes = Math.floor((ms % 3_600_000) / 60_000);
    return hours > 0 ? `${hours}h ${minutes}m left` : `${minutes}m left`;
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Escape") onclose();
    else if (event.key === "ArrowRight" && index < statuses.length - 1) { index += 1; progress = 0; }
    else if (event.key === "ArrowLeft" && index > 0) { index -= 1; progress = 0; }
    else if (event.code === "Space") { event.preventDefault(); paused = !paused; }
  }
</script>

<svelte:window onkeydown={keydown} />

{#if current}
  <div class="fixed inset-0 z-50 flex animate-fade flex-col bg-black text-white pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]" use:modalFocus role="dialog" aria-modal="true" aria-label="Status viewer">
    <div class="flex gap-1 px-3 pt-3">
      {#each statuses as status, i (status.id)}
        <div class="h-1 flex-1 overflow-hidden rounded-full bg-white/25">
          <div class="h-full bg-white" style={`width:${i < index ? 100 : i === index ? progress : 0}%`}></div>
        </div>
      {/each}
    </div>
    <header class="flex items-center gap-3 px-4 py-3">
      <Avatar avatar={current.authorAvatar} nick={current.authorNick} seed={current.authorId} px={38} />
      <div class="min-w-0 flex-1">
        <div class="truncate font-semibold">{current.authorNick}</div>
        <div class="text-xs text-white/70">{remaining(current)}{paused ? " · paused" : ""}</div>
      </div>
      <button
        class="grid size-10 place-items-center rounded-full bg-white/10 transition hover:bg-white/20"
        onclick={() => (paused = !paused)}
        aria-label={paused ? "Resume" : "Pause"}
      >
        <Icon name={paused ? "play" : "pause"} size={18} stroke={2.2} />
      </button>
      <button
        class="grid size-10 place-items-center rounded-full bg-white/10 transition hover:bg-white/20"
        onclick={onclose}
        aria-label="Close status"
      >
        <Icon name="x" size={18} stroke={2.2} />
      </button>
    </header>
    <div class="relative flex min-h-0 flex-1 items-center justify-center">
      <button
        class="absolute left-0 top-0 h-full w-1/4 cursor-w-resize"
        aria-label="Previous status"
        disabled={index === 0}
        onclick={() => { if (index > 0) { index -= 1; progress = 0; } }}
      ></button>
      {#if url}
        <img src={url} alt={current.caption || `Status by ${current.authorNick}`} class="max-h-full max-w-full object-contain" />
      {/if}
      <button
        class="absolute right-0 top-0 h-full w-1/4 cursor-e-resize"
        aria-label="Next status"
        disabled={index >= statuses.length - 1}
        onclick={() => { if (index < statuses.length - 1) { index += 1; progress = 0; } }}
      ></button>
    </div>
    {#if current.caption}
      <p class="px-6 pb-6 pt-2 text-center text-sm">{current.caption}</p>
    {/if}
  </div>
{/if}