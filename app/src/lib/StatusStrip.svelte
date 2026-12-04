<script lang="ts">
  import type { StatusRecord } from "./storage.ts";
  import Avatar from "./Avatar.svelte";

  let { statuses, selfId, onview, onadd }: {
    statuses: StatusRecord[];
    selfId: string;
    onview: (authorId: string) => void;
    onadd: () => void;
  } = $props();

  const mine = $derived(statuses.find((s) => s.authorId === selfId));
  const others = $derived(statuses.filter((s) => s.authorId !== selfId));
</script>

<div class="flex min-w-0 gap-3 overflow-x-auto border-b border-line px-3 py-3" aria-label="Photo statuses">
  <button class="flex w-16 shrink-0 flex-col items-center gap-1" onclick={onadd}>
    <span class="relative">
      <Avatar avatar={mine?.authorAvatar ?? ""} nick={mine?.authorNick ?? "You"} px={52} />
      <span class="absolute -bottom-0.5 -right-0.5 grid size-5 place-items-center rounded-full bg-accent text-xs font-bold text-accent-ink">+</span>
    </span>
    <span class="w-full truncate text-center text-[11px] text-ink-dim">{mine ? "Your status" : "Add status"}</span>
  </button>
  {#each others as status (status.authorId)}
    <button class="flex w-16 shrink-0 flex-col items-center gap-1" onclick={() => onview(status.authorId)}>
      <span class="rounded-full ring-2 ring-accent ring-offset-2 ring-offset-surface-0">
        <Avatar avatar={status.authorAvatar} nick={status.authorNick} px={52} />
      </span>
      <span class="w-full truncate text-center text-[11px]">{status.authorNick}</span>
    </button>
  {/each}
</div>