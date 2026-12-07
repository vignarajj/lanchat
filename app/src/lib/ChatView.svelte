<script lang="ts">
  import { untrack } from "svelte";
  import type { Conversation, FileRecord, GroupRecord, MessageRecord } from "./storage.ts";
  import Avatar from "./Avatar.svelte";

  let {
    conversation,
    messages,
    files,
    group = null,
    selfProfileId,
    selfId,
    online,
    typing,
    attachDisabled,
    onback,
    onsend,
    onretry,
    ontyping,
    ondraft,
    onattach,
    onaccept,
    ondecline,
    oncancel,
    onretryfile,
    ondownload,
    onclear,
    onexport,
  }: {
    conversation: Conversation;
    messages: MessageRecord[];
    files: FileRecord[];
    group?: GroupRecord | null;
    selfProfileId: string;
    selfId: string;
    online: boolean;
    typing: boolean;
    attachDisabled: boolean;
    onback: () => void;
    onsend: (text: string) => void;
    onretry: (messageId: string) => void;
    ontyping: () => void;
    ondraft: (text: string) => void;
    onattach: (file: File) => void;
    onaccept: (transferId: string) => void;
    ondecline: (transferId: string) => void;
    oncancel: (transferId: string) => void;
    onretryfile: (transferId: string) => void;
    ondownload: (transferId: string) => void;
    onclear: () => void;
    onexport: () => void;
  } = $props();

  type Item =
    | { kind: "msg"; key: string; ts: number; message: MessageRecord }
    | { kind: "file"; key: string; ts: number; file: FileRecord };

  const items = $derived<Item[]>(
    [
      ...messages.map((message) => ({ kind: "msg" as const, key: message.id, ts: message.ts, message })),
      ...files.map((file) => ({ kind: "file" as const, key: file.id, ts: file.createdAt, file })),
    ].sort((a, b) => a.ts - b.ts || a.key.localeCompare(b.key)),
  );

  let text = $state(untrack(() => conversation.draft ?? ""));
  let currentConversation = untrack(() => conversation.id);
  let scroller = $state<HTMLDivElement | null>(null);
  let fileInput = $state<HTMLInputElement | null>(null);
  let composer = $state<HTMLTextAreaElement | null>(null);

  $effect(() => {
    // Opening a chat should let you type straight away. Only on devices with
    // a precise pointer: on touch screens this would pop the keyboard over
    // the history the user opened the chat to read.
    void conversation.id;
    const el = composer;
    if (!el || typeof matchMedia === "undefined" || !matchMedia("(pointer: fine)").matches) return;
    queueMicrotask(() => {
      if (!el.disabled) el.focus({ preventScroll: true });
    });
  });

  $effect(() => {
    if (conversation.id !== currentConversation) {
      currentConversation = conversation.id;
      text = conversation.draft ?? "";
    }
  });

  $effect(() => {
    // Follow new messages/files while the view is open.
    void items.length;
    void conversation.id;
    queueMicrotask(() => scroller?.scrollTo({ top: scroller.scrollHeight }));
  });

  function submit(): void {
    const value = text;
    if (value.trim().length === 0 || !online) return;
    text = "";
    ondraft("");
    onsend(value);
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  }

  function pick(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) onattach(file);
    input.value = "";
  }

  function bytes(size: number): string {
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KiB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MiB`;
  }

  const active = new Set(["offering", "waiting", "sending", "receiving"]);
  const terminal = new Set(["failed", "cancelled", "declined", "interrupted"]);

  function fileState(file: FileRecord): string {
    switch (file.state) {
      case "offering": return "waiting for consent…";
      case "waiting": return file.direction === "in" ? "accept to receive" : "waiting for consent…";
      case "sending": return `sending · ${Math.round((file.progress / Math.max(1, file.size)) * 100)}%`;
      case "receiving": return `receiving · ${Math.round((file.progress / Math.max(1, file.size)) * 100)}%`;
      case "complete": return file.blob === undefined ? "complete · bytes no longer stored" : "complete";
      case "declined": return `declined${file.error ? ` · ${file.error}` : ""}`;
      case "cancelled": return `cancelled${file.error ? ` · ${file.error}` : ""}`;
      case "interrupted": return `interrupted${file.error ? ` · ${file.error}` : ""}`;
      case "failed": return `failed${file.error ? ` · ${file.error}` : ""}`;
      default: return file.state;
    }
  }

  function messageState(message: MessageRecord): string {
    if (group && message.direction === "out" && message.receipts) {
      const entries = Object.entries(message.receipts);
      const delivered = entries.filter(([, state]) => state === "delivered").length;
      return `${delivered}/${entries.length} delivered`;
    }
    switch (message.state) {
      case "pending": return "pending";
      case "sent": return "sent";
      case "delivered": return "delivered";
      case "failed": return `failed${message.error ? ` · ${message.error}` : ""}`;
    }
  }

  function memberNick(profileId: string): string {
    return group?.members.find((m) => m.profileId === profileId)?.nick ?? profileId.slice(0, 6);
  }

  function recipientSummary(file: FileRecord): string {
    if (!file.groupRecipients) return "";
    const entries = Object.entries(file.groupRecipients);
    const complete = entries.filter(([, state]) => state === "complete").length;
    return `${complete}/${entries.length} recipients complete`;
  }
</script>

<section class="flex h-full min-h-0 min-w-0 flex-col">
  <header class="flex items-center gap-3 border-b border-line px-3 py-2.5">
    <button class="rounded-lg bg-surface-2 px-2.5 py-1.5 text-sm md:hidden" onclick={onback} aria-label="Back to conversations">
      ←
    </button>
    <Avatar avatar={conversation.avatar} nick={conversation.nick} px={38} />
    <div class="min-w-0 flex-1">
      <div class="truncate font-semibold">
        {conversation.nick}
        {#if group}<span class="ml-1 text-xs font-normal text-ink-dim">· {group.members.length} members</span>{/if}
      </div>
      <div class="text-xs {online ? 'text-good' : 'text-ink-dim'}">
        {#if group}
          {group.state === "active"
            ? group.hostId === selfProfileId
              ? "you are host · relay active"
              : `host ${memberNick(group.hostId)} · relay active`
            : group.state === "ended"
              ? "group ended by host"
              : "host unavailable"}
        {:else}
          {online ? "online · direct channel open" : "offline · reconnect to send"}
        {/if}
        {#if typing}<span class="text-accent"> · typing…</span>{/if}
      </div>
    </div>
    <button class="rounded-lg bg-surface-2 px-3 py-1.5 text-xs hover:bg-line" onclick={onexport}>
      Export
    </button>
    <button class="rounded-lg bg-surface-2 px-3 py-1.5 text-xs hover:bg-line" onclick={onclear}>
      Clear
    </button>
  </header>

  <div bind:this={scroller} class="flex-1 space-y-3 overflow-y-auto p-4">
    {#each items as item (item.key)}
      {#if item.kind === "msg"}
        {@const message = item.message}
        {#if message.system}
          <p class="py-1 text-center text-xs text-ink-dim">{message.text}</p>
        {:else}
          <div class="flex {message.direction === 'out' ? 'justify-end' : 'justify-start'}">
            <div
              class="max-w-[85%] rounded-2xl px-3.5 py-2 {message.direction === 'out'
                ? 'bg-accent text-accent-ink'
                : 'bg-surface-2 text-ink'}"
            >
              {#if group && message.direction === "in"}
                <div class="mb-0.5 text-[11px] font-semibold text-ink-dim">
                  {memberNick(message.authorId ?? message.senderId)}
                </div>
              {/if}
              <p class="whitespace-pre-wrap break-words text-sm">{message.text}</p>
              <div class="mt-1 flex items-center justify-end gap-2 text-[10px] {message.direction === 'out' ? 'text-accent-ink/75' : 'text-ink-dim'}">
                <span>{new Date(message.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                {#if message.direction === "out"}
                  <span title={messageState(message)}>
                    {message.state === "delivered" ? "✓✓" : message.state === "sent" ? "✓" : message.state === "pending" ? "◷" : "⚠"}
                  </span>
                {/if}
              </div>
              {#if message.direction === "out" && message.state === "failed"}
                <button
                  class="mt-1 rounded bg-black/20 px-2 py-0.5 text-[11px] font-semibold"
                  onclick={() => onretry(message.id)}
                >
                  Retry · {message.error ?? "failed"}
                </button>
              {/if}
            </div>
          </div>
        {/if}
      {:else}
        {@const file = item.file}
        <div class="flex {file.direction === 'out' ? 'justify-end' : 'justify-start'}">
          <div class="w-full max-w-sm rounded-2xl bg-surface-2 p-3">
            <div class="flex items-start gap-3">
              <span class="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-1 text-xl" aria-hidden="true">📎</span>
              <div class="min-w-0 flex-1">
                <div class="truncate text-sm font-semibold" title={file.name}>{file.name}</div>
                <div class="text-xs text-ink-dim">{bytes(file.size)} · {file.type}</div>
                <div class="mt-1 text-xs {file.state === 'failed' || file.state === 'interrupted' ? 'text-bad' : 'text-ink-dim'}">
                  {fileState(file)}
                  {#if file.groupRecipients}<span> · {recipientSummary(file)}</span>{/if}
                </div>
              </div>
            </div>
            {#if active.has(file.state)}
              <div class="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-1">
                <div
                  class="h-full bg-accent transition-[width] duration-200"
                  style={`width:${Math.round((file.progress / Math.max(1, file.size)) * 100)}%`}
                ></div>
              </div>
            {/if}
            <div class="mt-2 flex flex-wrap gap-2">
              {#if file.direction === "in" && file.state === "waiting"}
                <button class="rounded-lg bg-accent px-3 py-1 text-xs font-semibold text-accent-ink" onclick={() => onaccept(file.id)}>
                  Accept
                </button>
                <button class="rounded-lg bg-surface-1 px-3 py-1 text-xs" onclick={() => ondecline(file.id)}>
                  Decline
                </button>
              {/if}
              {#if active.has(file.state)}
                <button class="rounded-lg bg-surface-1 px-3 py-1 text-xs" onclick={() => oncancel(file.id)}>
                  Cancel
                </button>
              {/if}
              {#if file.state === "complete" && file.blob !== undefined}
                <button class="rounded-lg bg-surface-1 px-3 py-1 text-xs" onclick={() => ondownload(file.id)}>
                  Download
                </button>
              {/if}
              {#if file.direction === "out" && terminal.has(file.state)}
                <button class="rounded-lg bg-surface-1 px-3 py-1 text-xs" onclick={() => onretryfile(file.id)}>
                  Retry from zero
                </button>
              {/if}
            </div>
          </div>
        </div>
      {/if}
    {:else}
      <p class="py-10 text-center text-sm text-ink-dim">No messages yet. Say hello.</p>
    {/each}
  </div>

  <div class="border-t border-line p-3">
    {#if !online}
      <p class="mb-2 text-xs text-warn">Peer offline — sending is disabled. Your draft is kept.</p>
    {/if}
    <div class="flex items-end gap-2">
      <input bind:this={fileInput} type="file" class="hidden" onchange={pick} />
      <button
        class="rounded-xl bg-surface-2 px-3 py-2.5 text-sm disabled:opacity-40"
        disabled={!online || attachDisabled}
        title={attachDisabled ? "Finish the current transfer first" : "Send a file (≤25 MiB)"}
        onclick={() => fileInput?.click()}
        aria-label="Attach file"
      >
        📎
      </button>
      <textarea
        bind:this={composer}
        class="max-h-32 min-h-[44px] flex-1 resize-none rounded-xl bg-surface-2 px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-accent disabled:opacity-50"
        placeholder={online ? "Message" : "Reconnect to send"}
        aria-label="Message"
        rows="1"
        disabled={!online}
        bind:value={text}
        oninput={() => { ondraft(text); ontyping(); }}
        onkeydown={keydown}
      ></textarea>
      <button
        class="rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink disabled:opacity-40"
        disabled={!online || text.trim().length === 0}
        onclick={submit}
      >
        Send
      </button>
    </div>
    <p class="mt-1.5 text-[11px] text-ink-dim">Enter to send · Shift+Enter for a new line · files ≤25 MiB</p>
  </div>
</section>