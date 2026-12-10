<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { Conversation, CustomSticker, FileRecord, GroupRecord, MessageRecord } from "./storage.ts";
  import { DISAPPEAR_CHOICES, disappearLabel, type LinkCard, type Sticker } from "./wire.ts";
  import { firstLink, linkify, plainCard } from "./links.ts";
  import LinkCardView from "./LinkCardView.svelte";
  import { emojiOnlyCount } from "./emoji.ts";
  import Avatar from "./Avatar.svelte";
  import type { AiService } from "./ai-service.ts";
  import StickerView from "./StickerView.svelte";
  import FilePreview from "./FilePreview.svelte";
  import { formatBytes, opensInViewer, previewKind } from "./previews.ts";
  import { carriesFiles, filesFrom } from "./send-files.ts";
  import StatusDot from "./StatusDot.svelte";
  import { clockTime, dayLabel } from "./time.ts";
  import { now } from "./today.svelte.ts";
  import Icon, { type IconName } from "./Icon.svelte";
  import { screens } from "./screens.ts";
  import LoadFailed from "./LoadFailed.svelte";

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
    onlinkpreview,
    onretry,
    oncancelqueued,
    ontyping,
    ondraft,
    onflushdraft,
    onattach,
    onaccept,
    ondecline,
    oncancel,
    onretryfile,
    ondownload,
    onclear,
    onexport,
    stickers,
    onsticker,
    onaddsticker,
    ondeletesticker,
    ontimer,
    ai,
    onaisettings,
  }: {
    /** Bring-your-own-model assist (0.7). */
    ai: AiService;
    /** Open Settings → AI assist. */
    onaisettings: () => void;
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
    /** Send text, with the link card for its first link when there is one. */
    onsend: (text: string, link?: LinkCard) => void;
    /** Ask this server for a link preview; resolves to a plain card when it can't. */
    onlinkpreview: (url: string, signal: AbortSignal) => Promise<LinkCard>;
    onretry: (messageId: string) => void;
    /** Withdraw a direct message that is still waiting for the person. */
    oncancelqueued: (messageId: string) => void;
    ontyping: () => void;
    ondraft: (text: string) => void;
    /** Write a pending draft now; called when this view goes away or switches chat. */
    onflushdraft: () => void;
    /** "drop" covers drop and paste, which are easy to do by accident. */
    onattach: (files: File[], via: "picker" | "drop") => void;
    onaccept: (transferId: string) => void;
    ondecline: (transferId: string) => void;
    oncancel: (transferId: string) => void;
    onretryfile: (transferId: string) => void;
    ondownload: (transferId: string) => void;
    onclear: () => void;
    onexport: () => void;
    /** The person's custom stickers. */
    stickers: CustomSticker[];
    onsticker: (sticker: Sticker) => void;
    onaddsticker: (file: File) => Promise<void>;
    ondeletesticker: (id: string) => void;
    /** Set the direct chat's disappearing-message timer in ms (0 = off). */
    ontimer?: (after: number) => void;
  } = $props();

  const timer = $derived(group ? 0 : (conversation.disappearAfter ?? 0));
  let timerOpen = $state(false);
  let timerButton = $state<HTMLButtonElement | null>(null);
  let timerMenu = $state<HTMLDivElement | null>(null);

  function closeTimer(focus = true): void {
    timerOpen = false;
    if (focus) timerButton?.focus({ preventScroll: true });
  }

  function chooseTimer(after: number): void {
    closeTimer();
    if (after !== timer) ontimer?.(after);
  }

  function openTimer(): void {
    timerOpen = !timerOpen;
    if (timerOpen) queueMicrotask(() => timerMenu?.querySelector<HTMLButtonElement>("[aria-checked=true]")?.focus());
  }

  function timerKey(event: KeyboardEvent): void {
    if (!timerOpen) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeTimer();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const options = [...(timerMenu?.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]") ?? [])];
    const index = options.indexOf(document.activeElement as HTMLButtonElement);
    const next = (index + (event.key === "ArrowDown" ? 1 : options.length - 1)) % options.length;
    event.preventDefault();
    options[next]?.focus();
  }

  function outsideTimer(event: MouseEvent): void {
    if (!timerOpen) return;
    const target = event.target as Node;
    if (timerMenu?.contains(target) || timerButton?.contains(target)) return;
    closeTimer(false);
  }

  /** The line shown for a timer notice. */
  function timerNotice(message: MessageRecord): string {
    const who = message.direction === "out" ? "You" : conversation.nick;
    return message.timer
      ? `${who} set disappearing messages to ${disappearLabel(message.timer)}`
      : `${who} turned off disappearing messages`;
  }

  let pickerOpen = $state(false);
  let pickerButton = $state<HTMLButtonElement | null>(null);

  // "Improve my draft" appears only when the operator has allowed a model
  // origin; nothing about it shows on a server that has AI assist off.
  let improveOpen = $state(false);
  let aiRev = $state(0);
  $effect(() => ai.subscribe(() => aiRev++));
  const aiOffered = $derived.by(() => {
    void aiRev;
    const status = ai.status();
    return status !== "off" && status !== "checking";
  });

  function useImproved(value: string): void {
    text = value;
    ondraft(text);
    improveOpen = false;
    const el = composer;
    queueMicrotask(() => {
      el?.focus({ preventScroll: true });
      el?.setSelectionRange(value.length, value.length);
    });
  }

  function closePicker(): void {
    pickerOpen = false;
    pickerButton?.focus({ preventScroll: true });
  }

  /** Type an emoji where the cursor is, keeping the picker open for more. */
  function insertEmoji(char: string): void {
    const el = composer;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    text = text.slice(0, start) + char + text.slice(end);
    ondraft(text);
    const caret = start + char.length;
    queueMicrotask(() => el?.setSelectionRange(caret, caret));
  }

  function sendSticker(sticker: Sticker): void {
    pickerOpen = false;
    onsticker(sticker);
  }

  type Item =
    | { kind: "msg"; key: string; ts: number; message: MessageRecord }
    | { kind: "file"; key: string; ts: number; file: FileRecord };

  const items = $derived<Item[]>(
    [
      ...messages.map((message) => ({ kind: "msg" as const, key: message.id, ts: message.ts, message })),
      ...files.map((file) => ({ kind: "file" as const, key: file.id, ts: file.createdAt, file })),
      // Stable sort on time only: ties keep the incoming order, and messages
      // arrive already in sender sequence (byMessageOrder). Breaking ties by
      // random id reordered bursts that landed in the same millisecond.
    ].sort((a, b) => a.ts - b.ts),
  );

  // Date dividers + bubble grouping: consecutive messages from the same
  // sender within 3 minutes stack tightly and share one timestamp row style.
  const GROUP_MS = 3 * 60_000;
  const rows = $derived(
    items.map((item, i) => {
      const prev = items[i - 1];
      const next = items[i + 1];
      const day = new Date(item.ts).toDateString();
      const showDate = !prev || new Date(prev.ts).toDateString() !== day;
      const sameAs = (other: Item | undefined) =>
        other !== undefined &&
        other.kind === "msg" &&
        item.kind === "msg" &&
        !other.message.system &&
        !item.message.system &&
        other.message.direction === item.message.direction &&
        (other.message.authorId ?? other.message.senderId) === (item.message.authorId ?? item.message.senderId) &&
        Math.abs(other.ts - item.ts) < GROUP_MS &&
        new Date(other.ts).toDateString() === day;
      return { item, showDate, joinPrev: !showDate && sameAs(prev), joinNext: sameAs(next) };
    }),
  );

  function fileIcon(file: FileRecord): IconName {
    if (file.type.startsWith("image/")) return "image";
    if (file.type.startsWith("video/") || file.type.startsWith("audio/")) return "play";
    if (/zip|tar|gzip|compressed|7z|rar/.test(file.type)) return "database";
    return "file";
  }

  function tick(message: MessageRecord): IconName {
    return message.state === "delivered"
      ? "checks"
      : message.state === "sent"
        ? "check"
        : message.state === "pending" || message.state === "queued"
          ? "clock"
          : "alert";
  }

  // Direct messages to someone offline wait on this device (offline
  // delivery); group messages and files still need the other side online.
  const canWrite = $derived(online || !group);

  let text = $state(untrack(() => conversation.draft ?? ""));
  // Leaving this chat (another tab, or the view closing) saves the draft now.
  onDestroy(() => onflushdraft());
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
      onflushdraft();
      currentConversation = conversation.id;
      improveOpen = false;
      text = conversation.draft ?? "";
    }
  });

  $effect(() => {
    // Follow new messages/files while the view is open.
    void items.length;
    void conversation.id;
    queueMicrotask(() => scroller?.scrollTo({ top: scroller.scrollHeight }));
  });

  // Link preview for the first link in the draft. The person can remove
  // it; sending before the preview arrives attaches the plain card.
  let draftLink = $state<string | null>(null);
  let draftCard = $state<LinkCard | null>(null);
  let removedLink = $state<string | null>(null);
  let linkTimer: ReturnType<typeof setTimeout> | undefined;
  let linkFetch: AbortController | null = null;

  function stopLinkFetch(): void {
    clearTimeout(linkTimer);
    linkFetch?.abort();
    linkFetch = null;
  }

  function followDraftLink(link: string | null): void {
    if (link === draftLink) return;
    stopLinkFetch();
    draftLink = link;
    draftCard = null;
    if (!link || link === removedLink) return;
    linkTimer = setTimeout(() => {
      const controller = new AbortController();
      linkFetch = controller;
      void onlinkpreview(link, controller.signal).then((card) => {
        if (!controller.signal.aborted && draftLink === link) draftCard = card;
      });
    }, 500);
  }

  $effect(() => {
    const link = firstLink(text);
    untrack(() => followDraftLink(link));
  });

  function removeDraftLink(): void {
    removedLink = draftLink;
    stopLinkFetch();
    draftCard = null;
    composer?.focus();
  }

  function submit(): void {
    const value = text;
    if (value.trim().length === 0 || !canWrite) return;
    const link = firstLink(value);
    let card: LinkCard | undefined;
    if (link && link !== removedLink) card = draftLink === link && draftCard ? draftCard : plainCard(link);
    stopLinkFetch();
    removedLink = null;
    improveOpen = false;
    text = "";
    ondraft("");
    onsend(value, card);
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    } else if (event.key === "Escape" && pickerOpen) {
      event.preventDefault();
      pickerOpen = false;
    }
  }

  /** Tapping the message box on a phone swaps the picker for the keyboard. */
  function typeWithKeyboard(event: PointerEvent): void {
    if (pickerOpen && event.pointerType === "touch") pickerOpen = false;
  }

  function pick(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    const picked = Array.from(input.files ?? []);
    if (picked.length > 0) onattach(picked, "picker");
    input.value = "";
  }

  // Files can also be dropped onto the chat, or pasted into it.
  let dragDepth = $state(0);
  const canAttach = $derived(online && !attachDisabled);

  function dragEnter(event: DragEvent): void {
    if (!canAttach || !carriesFiles(event.dataTransfer)) return;
    event.preventDefault();
    dragDepth += 1;
  }

  function dragLeave(event: DragEvent): void {
    if (carriesFiles(event.dataTransfer)) dragDepth = Math.max(0, dragDepth - 1);
  }

  function dragOver(event: DragEvent): void {
    if (canAttach && carriesFiles(event.dataTransfer)) event.preventDefault();
  }

  function drop(event: DragEvent): void {
    dragDepth = 0;
    if (!canAttach || !carriesFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    const dropped = filesFrom(event.dataTransfer);
    if (dropped.length > 0) onattach(dropped, "drop");
  }

  function paste(event: ClipboardEvent): void {
    const pasted = filesFrom(event.clipboardData);
    // Pasted text is left alone.
    if (!canAttach || pasted.length === 0) return;
    event.preventDefault();
    onattach(pasted, "drop");
  }

  // File open in the full-screen viewer (picture, PDF or Markdown).
  let viewing = $state<{ file: FileRecord; blob: Blob; kind: "image" | "pdf" | "markdown" } | null>(null);

  function openViewer(file: FileRecord): void {
    const kind = previewKind(file);
    if (file.blob && opensInViewer(kind)) viewing = { file, blob: file.blob, kind };
  }

  // True while the history is scrolled to the end, so a picture or video
  // that finishes loading keeps the newest message in view.
  let pinned = true;

  function scrolled(): void {
    if (scroller) pinned = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  }

  // The history shrinks when the picker docks (and grows back): keep the
  // newest message in view if that is where the person was reading.
  $effect(() => {
    const el = scroller;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (pinned) el.scrollTo({ top: el.scrollHeight });
    });
    observer.observe(el);
    return () => observer.disconnect();
  });

  function mediaLoaded(): void {
    if (pinned) scroller?.scrollTo({ top: scroller.scrollHeight });
  }

  const active = new Set(["offering", "waiting", "sending", "receiving"]);
  const terminal = new Set(["failed", "cancelled", "declined", "interrupted"]);

  /** "declined" alone, or with the reason when it says more. */
  function ended(file: FileRecord): string {
    return file.error && file.error !== file.state ? `${file.state} · ${file.error}` : file.state;
  }

  function fileState(file: FileRecord): string {
    switch (file.state) {
      // Not offered yet, or offered and unanswered.
      case "offering": return "waiting to send…";
      case "waiting": return file.direction === "in" ? "accept to receive" : "waiting for consent…";
      case "sending": return `sending · ${Math.round((file.progress / Math.max(1, file.size)) * 100)}%`;
      case "receiving": return `receiving · ${Math.round((file.progress / Math.max(1, file.size)) * 100)}%`;
      case "complete":
        // The sender still has its original, so only a received file can be lost.
        return file.direction === "in" && !file.blob && !file.onDisk ? "complete · bytes no longer stored" : "complete";
      case "declined":
      case "cancelled":
      case "interrupted":
      case "failed": return ended(file);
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
      case "queued": return `waiting for ${conversation.nick}`;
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

<svelte:window onkeydown={timerKey} onclick={outsideTimer} onpaste={paste} />

<section
  class="relative flex h-full min-h-0 min-w-0 flex-col"
  aria-label={`Chat with ${conversation.nick}`}
  ondragenter={dragEnter}
  ondragleave={dragLeave}
  ondragover={dragOver}
  ondrop={drop}
>
  {#if dragDepth > 0}
    <div class="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-card border-2 border-dashed border-ink-faint bg-surface-0/90">
      <p class="flex items-center gap-2 font-semibold"><Icon name="paperclip" size={18} /> Drop to send to {conversation.nick}</p>
    </div>
  {/if}
  <header class="flex items-center gap-3 border-b border-line px-3 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 md:px-5 md:pt-3 md:pb-3">
    <button
      class="icon-btn md:hidden"
      onclick={onback}
      aria-label="Back to conversations"
    >
      <Icon name="back" size={20} />
    </button>
    <Avatar
      avatar={conversation.avatar}
      nick={conversation.nick}
     
      icon={group && !conversation.avatar ? "groups" : undefined}
      px={40}
    />
    <div class="min-w-0 flex-1">
      <div class="flex items-baseline gap-2">
        <span class="truncate font-semibold">{conversation.nick}</span>
        {#if group}<span class="shrink-0 text-xs text-ink-faint">{group.members.length} members</span>{/if}
      </div>
      <div class="flex items-center gap-1.5 text-xs text-ink-dim">
        {#if typing}
          <span class="font-medium text-good">typing…</span>
        {:else}
          {#if group}
            <span class="size-1.5 rounded-full {online ? 'bg-good' : 'bg-ink-faint'}"></span>
          {:else}
            <span class="mx-0.5 flex"><StatusDot {online} size={8} /></span>
          {/if}
          <span class="truncate">
            {#if group}
              {group.state === "active"
                ? group.hostId === selfProfileId
                  ? "You're hosting"
                  : `Hosted by ${memberNick(group.hostId)}`
                : group.state === "ended"
                  ? "Group ended by host"
                  : "Host unavailable"}
            {:else}
              {online ? "Online" : "Offline"}
            {/if}
          </span>
        {/if}
      </div>
    </div>
    {#if !group}
      <div class="relative">
        <button
          bind:this={timerButton}
          class="icon-btn {timer ? 'bg-surface-2 text-ink!' : ''}"
          onclick={openTimer}
          title={timer ? `Disappearing messages: ${disappearLabel(timer)}` : "Disappearing messages: off"}
          aria-label="Disappearing messages"
          aria-haspopup="menu"
          aria-expanded={timerOpen}
        >
          <Icon name="timer" size={18} />
        </button>
        {#if timerOpen}
          <div
            bind:this={timerMenu}
            role="menu"
            aria-label="Disappearing messages"
            tabindex="-1"
            class="floating absolute top-11 right-0 z-30 w-60 p-1.5"
          >
            <p class="px-2.5 pt-1.5 pb-2 text-xs text-ink-dim">
              New messages and files disappear this long after delivery, on both devices.
            </p>
            {#each [0, ...DISAPPEAR_CHOICES] as choice (choice)}
              <button
                role="menuitemradio"
                aria-checked={choice === timer}
                class="flex w-full items-center justify-between rounded-control px-2.5 py-2 text-left text-sm hover:bg-surface-2 focus-visible:bg-surface-2"
                onclick={() => chooseTimer(choice)}
              >
                <span class="first-letter:uppercase">{disappearLabel(choice)}</span>
                {#if choice === timer}<Icon name="check" size={16} stroke={2.4} />{/if}
              </button>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
    <button
      class="icon-btn"
      onclick={onexport}
      title="Export chat (JSON)"
      aria-label="Export chat"
    >
      <Icon name="export" size={18} />
    </button>
    <button
      class="icon-btn icon-btn-danger"
      onclick={onclear}
      title="Clear chat history"
      aria-label="Clear chat history"
    >
      <Icon name="trash" size={18} />
    </button>
  </header>

  {#if timer}
    <p class="flex items-center justify-center gap-1.5 border-b border-line bg-surface-1 px-3 py-1.5 text-center text-xs text-ink-dim">
      <Icon name="timer" size={13} stroke={2.2} />
      Messages disappear {disappearLabel(timer)} after delivery. They are not exported.
    </p>
  {/if}

  <div bind:this={scroller} class="flex-1 overflow-y-auto px-3 py-4 md:px-6" onscroll={scrolled}>
    {#each rows as row (row.item.key)}
      {@const item = row.item}
      {#if row.showDate}
        <div class="my-4 flex justify-center first:mt-0">
          <span class="rounded-full bg-surface-2 px-3 py-1 text-[11px] font-medium text-ink-dim">
            {dayLabel(item.ts, now())}
          </span>
        </div>
      {/if}
      {#if item.kind === "msg"}
        {@const message = item.message}
        {@const out = message.direction === "out"}
        {#if message.timer !== undefined}
          <p class="my-3 flex items-center justify-center gap-1.5 text-center text-xs text-ink-faint">
            <Icon name="timer" size={12} stroke={2.2} />
            {timerNotice(message)}{#if out && message.state === "queued"} · waiting for {conversation.nick}{/if}
          </p>
        {:else if message.system}
          <p class="my-3 text-center text-xs text-ink-faint">{message.text}</p>
        {:else}
          {@const bigEmoji = message.sticker ? 0 : emojiOnlyCount(message.text)}
          {@const plain = message.sticker !== undefined || bigEmoji > 0}
          <div class="flex animate-fade {out ? 'justify-end' : 'justify-start'} {row.joinPrev ? 'mt-0.5' : 'mt-3'}">
            <div
              class="max-w-[82%] md:max-w-[68%] {plain ? 'px-1 py-1' : 'px-3.5 py-2'} {plain
                ? 'text-ink'
                : out
                  ? 'bg-accent text-accent-ink'
                  : 'bg-surface-2 text-ink'} rounded-2xl {out
                ? `${row.joinPrev ? 'rounded-tr-md' : ''} ${row.joinNext ? 'rounded-br-md' : ''}`
                : `${row.joinPrev ? 'rounded-tl-md' : ''} ${row.joinNext ? 'rounded-bl-md' : ''}`}"
            >
              {#if group && !out && !row.joinPrev}
                {@const author = message.authorId ?? message.senderId}
                <div class="mb-0.5 text-xs font-bold">{memberNick(author)}</div>
              {/if}
              {#if message.sticker}
                <StickerView sticker={message.sticker} px={128} />
              {:else if bigEmoji > 0}
                <p class="leading-tight break-words whitespace-pre-wrap {bigEmoji === 1 ? 'text-5xl' : 'text-4xl'}">{message.text}</p>
              {:else}
                <p class="text-[15px] leading-snug break-words whitespace-pre-wrap">
                  {#each linkify(message.text) as part, index (index)}{#if "href" in part}<a
                        href={part.href}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        class="underline underline-offset-2 break-all hover:opacity-80">{part.text}</a
                      >{:else}{part.text}{/if}{/each}
                </p>
                {#if message.link}
                  <div class="mt-1.5 mb-0.5 w-72 max-w-full">
                    <LinkCardView card={message.link} />
                  </div>
                {/if}
              {/if}
              <div class="mt-0.5 flex items-center justify-end gap-1 text-[10px] {plain ? 'text-ink-faint' : out ? 'text-accent-ink/60' : 'text-ink-faint'}">
                {#if message.ttl}
                  <span title={`Disappears ${disappearLabel(message.ttl)} after delivery`} aria-label="Disappearing message">
                    <Icon name="timer" size={11} stroke={2.2} />
                  </span>
                {/if}
                <span>{clockTime(message.ts)}</span>
                {#if out}
                  <span title={messageState(message)}>
                    <Icon name={tick(message)} size={13} stroke={2.2} />
                  </span>
                {/if}
              </div>
            </div>
          </div>
          {#if out && message.state === "queued"}
            <div class="mt-1 flex items-center justify-end gap-1.5 text-[11px] text-ink-dim">
              <Icon name="clock" size={12} stroke={2.2} /> Waiting for {conversation.nick}
              <button
                class="rounded-full px-1.5 py-0.5 font-semibold text-bad hover:bg-bad/10"
                onclick={() => oncancelqueued(message.id)}
                aria-label="Cancel this waiting message"
              >
                Cancel
              </button>
            </div>
          {/if}
          {#if out && message.state === "failed"}
            <div class="mt-1 flex justify-end">
              <button
                class="flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold text-bad hover:bg-bad/10"
                onclick={() => onretry(message.id)}
              >
                <Icon name="retry" size={12} stroke={2.2} /> Not delivered{message.error ? ` (${message.error})` : ""}. Retry
              </button>
            </div>
          {/if}
        {/if}
      {:else}
        {@const file = item.file}
        {@const look = fileIcon(file)}
        {@const kind = file.state === "complete" && file.blob ? previewKind(file) : null}
        <div class="mt-3 flex animate-fade {file.direction === 'out' ? 'justify-end' : 'justify-start'}">
          <div class="card w-full max-w-sm bg-surface-1 p-3">
            <div class="flex items-start gap-3">
              <span class="chip size-11"><Icon name={look} size={22} /></span>
              <div class="min-w-0 flex-1">
                <div class="truncate text-sm font-semibold" title={file.name}>{file.name}</div>
                <div class="text-xs text-ink-faint">{formatBytes(file.size)} · {file.type || "file"}</div>
                <div class="mt-0.5 text-xs {file.state === 'failed' || file.state === 'interrupted'
                  ? 'text-bad'
                  : file.state === 'complete'
                    ? 'text-good'
                    : 'text-ink-dim'}">
                  {fileState(file)}
                  {#if file.groupRecipients}<span> · {recipientSummary(file)}</span>{/if}
                  {#if file.ttl}<span class="text-ink-dim"> · disappears {disappearLabel(file.ttl)} after delivery</span>{/if}
                </div>
              </div>
            </div>
            {#if kind && file.blob}
              <FilePreview blob={file.blob} name={file.name} {kind} onopen={() => openViewer(file)} onload={mediaLoaded} />
            {/if}
            {#if active.has(file.state)}
              <div class="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-3">
                <div
                  class="h-full rounded-full bg-ink transition-[width] duration-200"
                  style={`width:${Math.round((file.progress / Math.max(1, file.size)) * 100)}%`}
                ></div>
              </div>
            {/if}
            <div class="mt-3 flex flex-wrap gap-2 empty:hidden">
              {#if file.direction === "in" && file.state === "waiting"}
                <button class="btn btn-primary btn-sm" onclick={() => onaccept(file.id)}>
                  <Icon name="download" size={14} /> Accept
                </button>
                <button class="btn btn-secondary btn-sm" onclick={() => ondecline(file.id)}>
                  <Icon name="x" size={14} /> Decline
                </button>
              {/if}
              {#if active.has(file.state)}
                <button class="btn btn-secondary btn-sm" onclick={() => oncancel(file.id)}>
                  <Icon name="x" size={14} /> Cancel
                </button>
              {/if}
              {#if kind === "pdf" || kind === "markdown"}
                <button class="btn btn-secondary btn-sm" onclick={() => openViewer(file)}>
                  <Icon name="expand" size={14} /> Open
                </button>
              {/if}
              {#if file.state === "complete" && (file.blob !== undefined || file.onDisk)}
                <button class="btn btn-secondary btn-sm" onclick={() => ondownload(file.id)}>
                  <Icon name="download" size={14} /> Save
                </button>
              {/if}
              {#if file.direction === "out" && terminal.has(file.state)}
                <button class="btn btn-secondary btn-sm" onclick={() => onretryfile(file.id)}>
                  <Icon name="retry" size={14} /> Send again
                </button>
              {/if}
            </div>
          </div>
        </div>
      {/if}
    {:else}
      <div class="grid h-full place-items-center text-center">
        <div class="grid animate-fade justify-items-center">
          <Avatar
            avatar={conversation.avatar}
            nick={conversation.nick}
           
            icon={group && !conversation.avatar ? "groups" : undefined}
            px={64}
          />
          <p class="mt-3 font-semibold">{group ? conversation.nick : `Say hi to ${conversation.nick}`}</p>
          <p class="mt-1 text-sm text-ink-dim">Messages stay on your devices.</p>
        </div>
      </div>
    {/each}
  </div>

  <div class="border-t border-line px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-5">
    {#if !online}
      <p class="mb-2 flex items-center gap-1.5 text-xs text-warn">
        <Icon name="info" size={14} />
        {#if group}
          {conversation.nick} is offline. Your draft is saved.
        {:else}
          {conversation.nick} is offline. Messages wait on this device and go out when you are both online.
        {/if}
      </p>
    {/if}
    {#if draftLink && draftLink !== removedLink}
      <div class="mb-2 flex items-start gap-2" aria-live="polite">
        <div class="min-w-0 flex-1">
          {#if draftCard}
            <LinkCardView card={draftCard} compact />
          {:else}
            <div class="flex items-center gap-2 rounded-control border border-dashed border-line-strong px-3 py-2 text-xs text-ink-dim">
              <Icon name="link" size={14} /> Getting a preview of {plainCard(draftLink).site}…
            </div>
          {/if}
        </div>
        <button
          type="button"
          class="icon-btn size-8 rounded-full"
          aria-label="Remove link preview"
          onclick={removeDraftLink}
        >
          <Icon name="x" size={16} />
        </button>
      </div>
    {/if}
    {#if improveOpen}
      {#key conversation.id}
        {#await screens.improveDraft() then m}
          <m.default
            {ai}
            draft={text}
            onuse={useImproved}
            onclose={() => {
              improveOpen = false;
              composer?.focus({ preventScroll: true });
            }}
            onsettings={onaisettings}
          />
        {:catch}
          <LoadFailed />
        {/await}
      {/key}
    {/if}
    <div class="relative flex items-end gap-2">
      <input bind:this={fileInput} type="file" multiple={!group} class="hidden" onchange={pick} />
      <button
        class="icon-btn size-11 rounded-full"
        disabled={!online || attachDisabled}
        title={attachDisabled ? "Finish the current transfer first" : "Send a file"}
        onclick={() => fileInput?.click()}
        aria-label="Attach file"
      >
        <Icon name="paperclip" size={20} />
      </button>
      <button
        bind:this={pickerButton}
        class="icon-btn size-11 rounded-full"
        disabled={!canWrite}
        title="Emoji and stickers"
        aria-label="Emoji and stickers"
        aria-expanded={pickerOpen}
        aria-haspopup="dialog"
        onclick={() => (pickerOpen = !pickerOpen)}
      >
        <Icon name={pickerOpen ? "keyboard" : "smile"} size={20} />
      </button>
      {#if aiOffered}
        <button
          class="icon-btn size-11 rounded-full"
          disabled={!canWrite || (text.trim() === "" && !improveOpen)}
          title={text.trim() === "" ? "Type a message first" : "Improve my draft"}
          aria-label="Improve my draft"
          aria-expanded={improveOpen}
          onclick={() => (improveOpen = !improveOpen)}
        >
          <Icon name="sparkles" size={20} />
        </button>
      {/if}
      <textarea
        bind:this={composer}
        class="field max-h-32 min-h-11 flex-1 resize-none rounded-3xl bg-surface-1 px-4 py-2.5 text-[15px] focus:border-ink-faint focus:shadow-none"
        placeholder={canWrite ? "Message" : "Waiting for them to come online"}
        aria-label="Message"
        rows="1"
        disabled={!canWrite}
        bind:value={text}
        oninput={() => { ondraft(text); ontyping(); }}
        onkeydown={keydown}
        onpointerdown={typeWithKeyboard}
      ></textarea>
      <button
        class="grid size-11 shrink-0 place-items-center rounded-full bg-accent text-accent-ink transition hover:opacity-85 active:scale-95 disabled:bg-surface-2 disabled:text-ink-faint"
        disabled={!canWrite || text.trim().length === 0}
        onclick={submit}
        aria-label="Send message"
        title="Send (Enter)"
      >
        <Icon name="send" size={20} stroke={2.2} />
      </button>
    </div>
    <!-- Docked under the composer: the chat above makes room for it. -->
    {#if pickerOpen}
      {#await screens.emojiPicker() then m}
        <m.default
          {stickers}
          onemoji={insertEmoji}
          onsticker={sendSticker}
          {onaddsticker}
          {ondeletesticker}
          onclose={closePicker}
        />
      {:catch}
        <LoadFailed />
      {/await}
    {/if}
  </div>
</section>

{#if viewing}
  {#await screens.fileViewer() then m}
    <m.default file={viewing.file} blob={viewing.blob} kind={viewing.kind} {ondownload} onclose={() => (viewing = null)} />
  {:catch}
    <LoadFailed />
  {/await}
{/if}
