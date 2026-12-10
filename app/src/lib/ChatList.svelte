<script lang="ts">
  import type { Conversation } from "./storage.ts";
  import Avatar from "./Avatar.svelte";
  import Icon from "./Icon.svelte";
  import StatusDot from "./StatusDot.svelte";
  import { listStamp } from "./time.ts";
  import { now } from "./today.svelte.ts";

  let { conversations, online, activeId, filter, kind = "chats", onfilter, onselect, onempty }: {
    conversations: Conversation[];
    /** Ids of the direct conversations whose person is connected now. */
    online?: ReadonlySet<string>;
    activeId: string | null;
    filter: string;
    kind?: "chats" | "groups";
    onfilter: (value: string) => void;
    onselect: (id: string) => void;
    onempty: () => void;
  } = $props();

  const visible = $derived(
    conversations.filter((c) => c.nick.toLowerCase().includes(filter.trim().toLowerCase())),
  );
</script>

<div class="flex h-full min-h-0 min-w-0 flex-col">
  {#if kind === "chats"}
    <div class="px-3 pt-3 pb-2">
      <label class="field flex min-h-10 items-center gap-2 py-0">
        <span class="text-ink-faint"><Icon name="search" size={16} /></span>
        <input
          class="w-full bg-transparent py-2 text-sm outline-none placeholder:text-ink-faint"
          placeholder="Search"
          aria-label="Search conversations by name"
          value={filter}
          oninput={(e) => onfilter(e.currentTarget.value)}
        />
      </label>
    </div>
  {/if}
  <div class="flex-1 overflow-y-auto px-2 pb-2">
    {#each visible as conversation (conversation.id)}
      {@const isGroup = conversation.id.startsWith("grp:")}
      <button
        class="flex w-full items-center gap-3 rounded-card px-2.5 py-2.5 text-left transition {activeId === conversation.id
          ? 'bg-surface-3'
          : 'hover:bg-surface-2'}"
        aria-current={activeId === conversation.id ? "true" : undefined}
        onclick={() => onselect(conversation.id)}
      >
        <span class="relative shrink-0">
          <Avatar
            avatar={conversation.avatar}
            nick={conversation.nick}
            icon={isGroup && !conversation.avatar ? "groups" : undefined}
            px={46}
          />
          {#if !isGroup}
            <span class="absolute right-0 bottom-0 flex">
              <StatusDot online={online?.has(conversation.id) ?? false} />
            </span>
          {/if}
        </span>
        <span class="min-w-0 flex-1">
          <span class="flex items-baseline justify-between gap-2">
            <span class="truncate font-semibold">{conversation.nick}</span>
            <span class="shrink-0 text-[11px] tabular-nums {conversation.unread > 0 ? 'font-bold text-ink' : 'text-ink-faint'}">
              {listStamp(conversation.lastMessageAt, now())}
            </span>
          </span>
          <span class="mt-0.5 flex items-center justify-between gap-2">
            <span class="truncate text-sm {conversation.unread > 0 ? 'text-ink' : 'text-ink-dim'}">
              {#if conversation.draft}
                <span class="font-semibold text-ink">Draft:</span> {conversation.draft}
              {:else}
                {conversation.lastPreview || (isGroup ? "Group created" : "Say hello")}
              {/if}
            </span>
            {#if conversation.unread > 0}
              <span class="count">
                {conversation.unread}
              </span>
            {/if}
          </span>
        </span>
      </button>
    {:else}
      <div class="animate-fade px-6 py-12 text-center">
        {#if filter}
          <p class="text-sm text-ink-dim">Nothing matches “{filter}”.</p>
        {:else}
          <span class="chip mx-auto size-14 rounded-2xl!">
            <Icon name={kind === "groups" ? "groups" : "people"} size={26} />
          </span>
          <p class="mt-3 font-semibold">{kind === "groups" ? "No groups yet" : "No conversations yet"}</p>
          <p class="mt-1 text-sm text-ink-dim">
            {kind === "groups" ? "Start one with 2–4 people who are online." : "Start one with someone in this room."}
          </p>
          <button
            class="btn btn-primary mt-4"
            onclick={onempty}
          >
            <Icon name={kind === "groups" ? "plus" : "people"} size={16} />
            {kind === "groups" ? "New group" : "Find people"}
          </button>
        {/if}
      </div>
    {/each}
  </div>
</div>
