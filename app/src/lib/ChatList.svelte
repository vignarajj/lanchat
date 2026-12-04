<script lang="ts">
  import type { Conversation } from "./storage.ts";
  import Avatar from "./Avatar.svelte";

  let { conversations, activeId, filter, onfilter, onselect, onpeople }: {
    conversations: Conversation[];
    activeId: string | null;
    filter: string;
    onfilter: (value: string) => void;
    onselect: (id: string) => void;
    onpeople: () => void;
  } = $props();

  const visible = $derived(
    conversations.filter((c) => c.nick.toLowerCase().includes(filter.trim().toLowerCase())),
  );

  function time(ts: number): string {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
</script>

<div class="flex h-full min-w-0 flex-col">
  <div class="p-3">
    <input
      class="w-full rounded-xl bg-surface-2 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-accent"
      placeholder="Filter conversations"
      aria-label="Filter conversations by name"
      value={filter}
      oninput={(e) => onfilter(e.currentTarget.value)}
    />
  </div>
  <div class="flex-1 overflow-y-auto px-2 pb-2">
    {#each visible as conversation (conversation.id)}
      <button
        class="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left {activeId === conversation.id ? 'bg-surface-2' : 'hover:bg-surface-2/60'}"
        onclick={() => onselect(conversation.id)}
      >
        <Avatar avatar={conversation.avatar} nick={conversation.nick} px={44} />
        <span class="min-w-0 flex-1">
          <span class="flex items-baseline justify-between gap-2">
            <span class="truncate font-semibold">{conversation.nick}</span>
            <span class="shrink-0 text-[11px] text-ink-dim">{time(conversation.lastMessageAt)}</span>
          </span>
          <span class="flex items-center justify-between gap-2">
            <span class="truncate text-sm text-ink-dim">{conversation.lastPreview || "No messages yet"}</span>
            {#if conversation.unread > 0}
              <span class="grid min-w-5 place-items-center rounded-full bg-accent px-1.5 text-xs font-semibold text-accent-ink">
                {conversation.unread}
              </span>
            {/if}
          </span>
        </span>
      </button>
    {:else}
      <div class="px-4 py-10 text-center text-sm text-ink-dim">
        <p>No conversations{filter ? " match this filter" : " yet"}.</p>
        {#if !filter}
          <button class="mt-3 rounded-lg bg-accent px-4 py-2 font-semibold text-accent-ink" onclick={onpeople}>
            Find people in the room
          </button>
        {/if}
      </div>
    {/each}
  </div>
</div>