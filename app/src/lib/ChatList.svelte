<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Conversation } from "./storage.ts";
  import { SEARCH_MIN, type SearchHit } from "./search.ts";
  import Avatar from "./Avatar.svelte";
  import Icon from "./Icon.svelte";
  import StatusDot from "./StatusDot.svelte";
  import { listStamp } from "./time.ts";
  import { now } from "./today.svelte.ts";

  let { conversations, online, activeId, filter, kind = "chats", hits = [], onfilter, onselect, onempty, onhit, ongroup, children }: {
    children?: Snippet;
    ongroup?: () => void;
    conversations: Conversation[];
    /** Ids of the direct conversations whose person is connected now. */
    online?: ReadonlySet<string>;
    activeId: string | null;
    filter: string;
    kind?: "chats" | "groups";
    onfilter: (value: string) => void;
    onselect: (id: string) => void;
    onempty: () => void;
    /** Messages matching the search, newest first. */
    hits?: SearchHit[];
    onhit?: (hit: SearchHit) => void;
  } = $props();

  const visible = $derived(
    conversations.filter((c) => c.nick.toLowerCase().includes(filter.trim().toLowerCase())),
  );
  const unmarked = (preview: string) => preview.replace(/```[\w+#.-]*|`/g, "").trim();
  const searching = $derived(kind === "chats" && filter.trim().length >= SEARCH_MIN);
  const names = $derived(new Map(conversations.map((c) => [c.id, c.nick])));
  let folded = $state<Record<string, boolean>>({});
  const sections = $derived(kind === "groups" || filter.trim() ? [{ label: "", rows: visible }] : [
    { label: "Pinned", rows: visible.filter((c) => c.pinnedAt !== undefined) },
    { label: "Groups", rows: visible.filter((c) => c.pinnedAt === undefined && c.id.startsWith("grp:")) },
    { label: "Direct messages", rows: visible.filter((c) => c.pinnedAt === undefined && !c.id.startsWith("grp:")) },
  ]);
</script>

<div class="flex min-h-0 min-w-0 flex-1 flex-col">
  {#if kind === "chats"}
    <div class="shrink-0 px-3 pt-2 pb-1">
      <div class="field flex min-h-10 items-center gap-2 py-0">
        <span class="text-ink-faint"><Icon name="search" size={16} /></span>
        <input
          class="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none placeholder:text-ink-faint"
          id="workspace-search"
          placeholder="Search chats and messages"
          onkeydown={(e) => { if (e.key === "Escape") onfilter(""); }}
          aria-label="Search names and messages"
          value={filter}
          oninput={(e) => onfilter(e.currentTarget.value)}
        />
        {#if filter}
          <button class="icon-btn size-7" aria-label="Clear search" onclick={() => onfilter("")}><Icon name="x" size={14} /></button>
        {/if}
      </div>
    </div>
  {/if}
  <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
    {#if !filter.trim()}{@render children?.()}{/if}
    {#each sections as section (section.label)}
      {#if section.label && (section.rows.length || section.label !== "Pinned")}
        <div class="mt-2 flex items-center gap-2 px-1">
          <button class="flex min-h-9 flex-1 items-center gap-1.5 rounded-md px-1.5 text-sm font-semibold hover:bg-surface-2"
            aria-expanded={!folded[section.label]} onclick={() => (folded[section.label] = !folded[section.label])}>
            <span class:rotate-90={!folded[section.label]}><Icon name="chevron" size={14} /></span>
            {section.label}
            {#if folded[section.label]}
              {@const unread = section.rows.reduce((n, c) => n + c.unread, 0)}
              {#if unread}<span class="count ml-auto">{unread}</span>{/if}
            {/if}
          </button>
          {#if section.label !== "Pinned"}
            <button class="icon-btn size-9" title={section.label === "Groups" ? "New group" : "New direct message"}
              aria-label={section.label === "Groups" ? "New group" : "New direct message"}
              onclick={section.label === "Groups" ? ongroup : onempty}>
              <Icon name="plus" size={18} />
            </button>
          {/if}
        </div>
      {/if}
      {#if !folded[section.label]}
        {#each section.rows as conversation (conversation.id)}
          {@const isGroup = conversation.id.startsWith("grp:")}
          <button
            class="conversation-row flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-surface-2"
            aria-current={activeId === conversation.id ? "true" : undefined}
            title={conversation.nick}
            onclick={() => onselect(conversation.id)}
          >
            <span class="relative grid w-7 shrink-0 place-items-center">
              {#if isGroup && !conversation.avatar}
                <span class="text-xl font-medium" aria-hidden="true">#</span>
              {:else}
                <Avatar avatar={conversation.avatar} nick={conversation.nick} px={28} />
              {/if}
              {#if !isGroup}
                <span class="absolute -right-0.5 -bottom-0.5 flex"><StatusDot online={online?.has(conversation.id) ?? false} size={10} /></span>
              {/if}
            </span>
            <span class="min-w-0 flex-1">
              <span class="flex items-baseline justify-between gap-2">
                <span class="truncate text-[15px] {conversation.unread ? 'font-bold' : 'font-medium'}">{conversation.nick}</span>
                <span class="row-preview shrink-0 text-[11px] tabular-nums text-ink-dim">{listStamp(conversation.lastMessageAt, now())}</span>
              </span>
              <span class="row-preview mt-0.5 block truncate text-xs text-ink-dim">
                {#if conversation.draft}
                  <span class="font-semibold">Draft</span> · {conversation.draft}
                {:else}
                  {unmarked(conversation.lastPreview) || (isGroup ? "Group created" : "Say hello")}
                {/if}
              </span>
            </span>
            {#if conversation.draft}<span class="draft-flag text-xs italic">Draft</span>{/if}
            {#if conversation.pinnedAt !== undefined}
              <span class="shrink-0" role="img" aria-label="Pinned"><Icon name="pin" size={13} /></span>
            {/if}
            {#if conversation.unread > 0}<span class="count">{conversation.unread}</span>{/if}
          </button>
        {:else}
          {#if section.label && section.label !== "Pinned"}
            <button class="ml-6 rounded-md px-2 py-2 text-sm text-ink-dim hover:bg-surface-2 hover:text-ink"
              onclick={section.label === "Groups" ? ongroup : onempty}>
              {section.label === "Groups" ? "Create a group" : "Find people"}
            </button>
          {/if}
        {/each}
      {/if}
    {/each}
    {#if visible.length === 0 && filter && (!searching || !hits.length)}
      <p class="px-3 py-8 text-center text-sm break-words text-ink-dim">Nothing matches “{filter}”.</p>
    {:else if kind === "groups" && !visible.length}
      <p class="py-10 text-center text-sm text-ink-dim">No groups yet. Start one with people who are online.</p>
    {/if}
    {#if searching && hits.length > 0}
      <h2 class="px-2.5 pt-3 pb-1 text-xs font-semibold text-ink-dim">Messages</h2>
      <ul>
        {#each hits as hit (hit.messageId)}
          <li>
            <button class="w-full rounded-card px-2.5 py-2 text-left transition hover:bg-surface-2" onclick={() => onhit?.(hit)}>
              <span class="flex items-baseline justify-between gap-2">
                <span class="truncate text-sm font-semibold">{names.get(hit.conversationId)}</span>
                <span class="shrink-0 text-[11px] tabular-nums text-ink-faint">{listStamp(hit.ts, now())}</span>
              </span>
              <span class="mt-0.5 line-clamp-2 text-sm break-words text-ink-dim">{hit.before}<strong class="font-semibold text-ink">{hit.match}</strong>{hit.after}</span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>
