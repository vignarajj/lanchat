<script lang="ts">
  import type { StatusRecord } from "./storage.ts";
  import Avatar from "./Avatar.svelte";
  import Icon from "./Icon.svelte";

  let { statuses, selfId, selfAvatar = "", selfNick = "You", onview, onadd }: {
    statuses: StatusRecord[];
    selfId: string;
    selfAvatar?: string;
    selfNick?: string;
    onview: (authorId: string) => void;
    onadd: () => void;
  } = $props();

  const mine = $derived(statuses.find((s) => s.authorId === selfId));
  const others = $derived(statuses.filter((s) => s.authorId !== selfId));
  // A solid ink ring marks a status that can be opened.
  const RING = "bg-ink";
</script>

<!-- shrink-0: a horizontal scroller in a flex column would otherwise shrink and clip its labels. -->
<div class="status-strip flex min-w-0 shrink-0 gap-2 overflow-x-auto border-b border-line px-3 py-2" aria-label="Photo statuses">
  <button
    class="flex shrink-0 items-center {others.length ? 'w-20 flex-col gap-1' : 'w-full gap-3 rounded-lg px-2 py-1 hover:bg-surface-2'}"
    onclick={onadd}
    aria-label={mine ? "Replace your status" : "Add a photo status"}
  >
    <span class="relative rounded-xl p-0.5 {mine ? RING : 'bg-line-strong'}">
      <span class="block rounded-[10px] bg-surface-0 p-0.5">
        <Avatar avatar={selfAvatar} nick={selfNick} px={32} />
      </span>
      <span
        class="absolute -right-0.5 -bottom-0.5 grid size-5 place-items-center rounded-full bg-accent text-accent-ink ring-2 ring-surface-0"
        aria-hidden="true"
      >
        <Icon name="plus" size={12} stroke={3} />
      </span>
    </span>
    <span class="text-ink-dim {others.length ? 'text-[11px]' : 'text-sm'}">
      {#if others.length}{mine ? "Your status" : "Add status"}{:else}{mine ? "Replace your status" : "Add a photo status"}{/if}
    </span>
  </button>
  {#each others as status (status.authorId)}
    <button class="flex w-14 shrink-0 flex-col items-center gap-1" onclick={() => onview(status.authorId)}>
      <span class="rounded-xl p-0.5 {RING}">
        <span class="block rounded-[10px] bg-surface-0 p-0.5">
          <Avatar avatar={status.authorAvatar} nick={status.authorNick} px={32} />
        </span>
      </span>
      <span class="w-full truncate text-center text-[11px]">{status.authorNick}</span>
    </button>
  {/each}
</div>
