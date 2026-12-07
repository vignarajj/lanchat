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
  const RING = "bg-[conic-gradient(from_200deg,var(--color-hue-pink),var(--color-hue-amber),var(--color-hue-violet),var(--color-hue-blue),var(--color-hue-pink))]";
</script>

<!-- shrink-0: a horizontal scroller in a flex column would otherwise shrink and clip its labels. -->
<div class="flex min-w-0 shrink-0 gap-3 overflow-x-auto border-b border-line px-3 pt-3 pb-2.5" aria-label="Photo statuses">
  <button
    class="flex w-16 shrink-0 flex-col items-center gap-1.5"
    onclick={onadd}
    aria-label={mine ? "Replace your status" : "Add a photo status"}
  >
    <span class="relative rounded-full p-[2.5px] {mine ? RING : 'bg-line-strong'}">
      <span class="block rounded-full bg-surface-0 p-[2px]">
        <Avatar avatar={selfAvatar} nick={selfNick} seed={selfId} px={50} />
      </span>
      <span
        class="absolute -right-0.5 -bottom-0.5 grid size-5 place-items-center rounded-full bg-solid-blue text-white ring-2 ring-surface-0"
        aria-hidden="true"
      >
        <Icon name="plus" size={12} stroke={3} />
      </span>
    </span>
    <span class="w-full truncate text-center text-[11px] text-ink-dim">{mine ? "Your status" : "Add status"}</span>
  </button>
  {#each others as status (status.authorId)}
    <button class="flex w-16 shrink-0 flex-col items-center gap-1.5" onclick={() => onview(status.authorId)}>
      <span class="rounded-full p-[2.5px] {RING}">
        <span class="block rounded-full bg-surface-0 p-[2px]">
          <Avatar avatar={status.authorAvatar} nick={status.authorNick} seed={status.authorId} px={50} />
        </span>
      </span>
      <span class="w-full truncate text-center text-[11px]">{status.authorNick}</span>
    </button>
  {/each}
</div>
