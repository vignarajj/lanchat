<script module lang="ts">
  const formattedDrafts = new Map<string, { text: string; html: string }>();
  const TOOLBAR_KEY = "lanchat.formatting.v1";
</script>

<script lang="ts">
  import type { DeviceInfo } from "./device-identity.ts";
  import { isSilent, reactionText, type AppPayload } from "./app-message.ts";
  import { quoteLine, withQuote } from "./reply.ts";
  import { REACTIONS, reactionsByMessage } from "./reactions.ts";
  import GameCard from "./GameCard.svelte";
  import GamePanel from "./GamePanel.svelte";
  import PollCard from "./PollCard.svelte";
  import PollPanel from "./PollPanel.svelte";
  import { onDestroy, tick as rendered, untrack } from "svelte";
  import { earlier, reveal, windowStart } from "./history-window.ts";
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
  import { canSave, fileState } from "./file-label.ts";
  import Composer from "./Composer.svelte";
  import { renderRich } from "./rich.ts";
  import { codeBlocks } from "./code-blocks.ts";
  import { codeHtml } from "./code.ts";
  import { pasteFile } from "./long-paste.ts";
  import { validMessageText, validRich } from "./wire.ts";
  import { modalFocus } from "./focus.ts";
  import GroupInfo from "./GroupInfo.svelte";
  import StatusDot from "./StatusDot.svelte";
  import { clockTime, dayLabel } from "./time.ts";
  import { now } from "./today.svelte.ts";
  import Icon, { type IconName } from "./Icon.svelte";
  import { screens } from "./screens.ts";
  import LoadFailed from "./LoadFailed.svelte";

  let {
    conversation,
    messages,
    deviceInfo = {},
    files,
    group = null,
    selfProfileId,
    selfNick,
    selfAvatar = "",
    selfId,
    online,
    typing,
    attachDisabled,
    onback,
    onsend,
    onlinkpreview,
    previewsEnabled = false,
    visible = true,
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
    onloadfile = async (file: FileRecord) => file.blob,
    onclear,
    ongroupinfo,
    onexport,
    stickers,
    onsticker,
    onaddsticker,
    ondeletesticker,
    ontimer,
    onapp,
    onpin,
    onsavenote,
    isPinned = false,
    ai,
    onaisettings,
    jumpTo = null,
    onjumped,
  }: {
    /** A message to scroll to and mark (from search). */
    jumpTo?: string | null;
    onjumped?: () => void;
    /** Bring-your-own-model assist (0.7). */
    ai: AiService;
    /** Open Settings → AI assist. */
    onaisettings: () => void;
    conversation: Conversation;
    messages: MessageRecord[];
    deviceInfo?: Record<string, DeviceInfo>;
    files: FileRecord[];
    group?: GroupRecord | null;
    selfProfileId: string;
    selfNick: string;
    selfAvatar?: string;
    selfId: string;
    online: boolean;
    typing: boolean;
    attachDisabled: boolean;
    onback: () => void;
    /** Send text, with the link card for its first link when there is one. */
    onsend: (text: string, link?: LinkCard, rich?: string) => Promise<boolean> | boolean;
    previewsEnabled?: boolean;
    visible?: boolean;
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
    /** Resolves false when a single file could not be offered. */
    onattach: (files: File[], via: "picker" | "drop") => void | Promise<boolean>;
    onaccept: (transferId: string) => void;
    ondecline: (transferId: string) => void;
    oncancel: (transferId: string) => void;
    onretryfile: (transferId: string) => void;
    ondownload: (transferId: string) => void;
    /** The bytes of a stored file, opened when they are to be shown. */
    onloadfile?: (file: FileRecord) => Promise<Blob | undefined>;
    onclear: () => void;
    /** Change a group's name, picture or description. */
    ongroupinfo?: (patch: { name: string; photo: string; about: string }) => Promise<void>;
    onexport: () => void;
    /** The person's custom stickers. */
    stickers: CustomSticker[];
    onsticker: (sticker: Sticker) => void;
    onaddsticker: (file: File) => Promise<void>;
    ondeletesticker: (id: string) => void;
    /** Set the direct chat's disappearing-message timer in ms (0 = off). */
    ontimer?: (after: number) => void;
    /** Send a step of a game or poll. */
    onapp: (app: AppPayload, text: string) => Promise<boolean>;
    /** Pin this chat to the top of the list, or unpin it. */
    onpin: () => void;
    /** Keep text or a code block in your own notes. */
    onsavenote: (body: string, code?: { lang: string }) => void;
    isPinned?: boolean;
  } = $props();

  let playOpen = $state(false);
  let pollOpen = $state(false);
  // By id: the chat's record is a new object after every message, which must not close what is being filled in.
  const chatId = $derived(conversation.id);
  $effect(() => {
    void chatId;
    playOpen = false;
    pollOpen = false;
  });

  let groupInfoOpen = $state(false);
  let contactOpen = $state(false);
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
    if (contactOpen && event.key === "Escape") {
      contactOpen = false;
      return;
    }
    if (moreOpen && event.key === "Escape") {
      moreOpen = false;
      moreButton?.focus();
      return;
    }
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
    if (moreOpen && event.target instanceof Element && !moreButton?.contains(event.target) &&
        !event.target.closest("#composer-actions")) moreOpen = false;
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

  let toolsOpen = $state(false);

  function putResult(value: string, replace: boolean): void {
    toolsOpen = false;
    if (replace) {
      composer?.setContent(value);
      draftChanged(value, null);
    } else composer?.insertText(text.trim() === "" ? value : `\n${value}`);
    queueMicrotask(() => composer?.focus());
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

  // "Explain" is offered only for a model on this device.
  const explainable = $derived.by(() => {
    void aiRev;
    return ai.canExplain();
  });
  let explaining = $state.raw<{ text: string } | null>(null);

  function explain(value: string): void {
    improveOpen = false;
    toolsOpen = false;
    explaining = { text: value };
  }

  const saveCode = (code: string, lang: string) => onsavenote(code, { lang });
  const codeContent = (html: string, message: MessageRecord) => ({
    html,
    ...(message.ttl ? {} : { save: saveCode }),
    ...(explainable && !message.ttl ? { explain } : {}),
  });

  function useImproved(value: string): void {
    composer?.setContent(value);
    draftChanged(value, null);
    improveOpen = false;
    queueMicrotask(() => composer?.focus());
  }

  /** A computer with a mouse: focusing the box does not raise a keyboard over the chat. */
  const finePointer = (): boolean => typeof matchMedia !== "undefined" && matchMedia("(pointer: fine)").matches;

  function closePicker(): void {
    pickerOpen = false;
    if (finePointer()) composer?.focus();
    else pickerButton?.focus({ preventScroll: true });
  }

  /** Type an emoji where the cursor is, keeping the picker open for more. */
  function insertEmoji(char: string, byKeyboard = false): void {
    composer?.insertText(char);
    // Show the cursor after what was just picked.
    if (!byKeyboard && finePointer()) composer?.focus();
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
      ...messages.filter((m) => !isSilent(m)).map((message) => ({ kind: "msg" as const, key: message.id, ts: message.ts, message })),
      ...files.map((file) => ({ kind: "file" as const, key: file.id, ts: file.createdAt, file })),
      // Stable sort on time only: ties keep the incoming order, and messages
      // arrive already in sender sequence (byMessageOrder). Breaking ties by
      // random id reordered bursts that landed in the same millisecond.
    ].sort((a, b) => a.ts - b.ts),
  );

  // Date dividers and timeline grouping: consecutive messages from the same
  // sender within 3 minutes stack tightly and share one timestamp row style.
  const GROUP_MS = 3 * 60_000;
  // Only the part of a long chat near where the person is reading is drawn (history-window.ts).
  // `readingFrom` holds the top still while they are scrolled up; null follows the newest.
  let readingFrom = $state<string | null>(null);
  const start = $derived(windowStart(items, readingFrom));
  const rows = $derived(
    items.slice(start).map((item, j) => {
      const i = start + j;
      const prev = items[i - 1];
      const next = items[i + 1];
      const day = new Date(item.ts).toDateString();
      // The first row drawn says its day, so the page never starts without one.
      const showDate = j === 0 || !prev || new Date(prev.ts).toDateString() !== day;
      const sameAs = (other: Item | undefined) =>
        other !== undefined &&
        other.kind === "msg" &&
        item.kind === "msg" &&
        !other.message.system &&
        !item.message.system &&
        other.message.direction === item.message.direction &&
        other.message.proof?.key === item.message.proof?.key &&
        (other.message.authorId ?? other.message.senderId) === (item.message.authorId ?? item.message.senderId) &&
        Math.abs(other.ts - item.ts) < GROUP_MS &&
        new Date(other.ts).toDateString() === day;
      return { item, showDate, joinPrev: !showDate && sameAs(prev), joinNext: sameAs(next) };
    }),
  );

  /** Quote a message above what is being written. */
  function reply(message: MessageRecord): void {
    if (message.ttl || message.expired) return;
    const who = message.direction === "out" ? selfNick : group ? memberNick(message.authorId ?? message.senderId) : conversation.nick;
    const next = withQuote(quoteLine(who, message.text), text, html);
    composer?.setReply(next.html);
    draftChanged(next.text, next.html);
  }

  const reactions = $derived(reactionsByMessage(messages));
  /** The message whose row of emoji is open. */
  let reactingTo = $state<string | null>(null);

  /** Put my reaction on a message, change it, or take it back by pressing it again. */
  function react(message: MessageRecord, emoji: string): void {
    reactingTo = null;
    if (message.ttl || message.expired || timer || !canWrite) return;
    const mine = reactions.get(message.id)?.find((r) => r.who.includes(selfProfileId))?.emoji;
    const e = mine === emoji ? "" : emoji;
    onapp({ t: "react", m: message.id, e }, reactionText(e));
  }

  const gameName = (id: string) =>
    group ? (group.members.find((m) => m.profileId === id)?.nick ?? "Someone") : conversation.nick;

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

  // Messages to someone offline wait on this device and go out when they are
  // back, in a group as in a direct chat. A group that has ended takes none.
  const canWrite = $derived(!group || group.state === "active");

  let text = $state(untrack(() => conversation.draft ?? ""));
  // Leaving this chat (another tab, or the view closing) saves the draft now.
  onDestroy(() => onflushdraft());
  let currentConversation = untrack(() => conversation.id);
  let scroller = $state<HTMLDivElement | null>(null);
  let fileInput = $state<HTMLInputElement | null>(null);
  let composer = $state<Composer | null>(null);
  // Cards that float over the chat (an incoming file offer) sit above the message box, however tall it is.
  let footHeight = $state(0);
  $effect(() => {
    if (footHeight === 0) return;
    const root = document.documentElement;
    root.style.setProperty("--chat-foot", `${footHeight + 8}px`);
    return () => root.style.removeProperty("--chat-foot");
  });

  $effect(() => {
    // Opening a chat should let you type straight away. Only on devices with
    // a precise pointer: on touch screens this would pop the keyboard over
    // the history the user opened the chat to read.
    void chatId;
    const el = composer;
    if (!el || typeof matchMedia === "undefined" || !matchMedia("(pointer: fine)").matches) return;
    queueMicrotask(() => {
      // A lazy-loaded chat can mount after the search shortcut already focused its field.
      if (!document.activeElement?.matches("input, textarea, select, [contenteditable=true]")) el.focus();
    });
  });

  $effect(() => {
    if (conversation.id !== currentConversation) {
      onflushdraft();
      currentConversation = conversation.id;
      readingFrom = null;
      improveOpen = false;
      moreOpen = false;
      reactingTo = null;
      timerOpen = false;
      contactOpen = groupInfoOpen = false;
      draftRevision++;
      sendAttempt++;
      sending = false;
      tooLong = false;
      longPaste = null;
      toolsOpen = false;
      explaining = null;
      text = conversation.draft ?? "";
      html = formattedFor(conversation.id, text);
      composer?.setContent(text, html);
    }
  });

  // A search result holds the view on its message for a moment, so files that
  // load just after the chat opens do not pull it back to the end.
  let holding: string | null = null;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;

  function showMessage(id: string): void {
    const found = scroller?.querySelector<HTMLElement>(`[data-mid="${CSS.escape(id)}"]`);
    if (!found) return;
    pinned = false;
    found.scrollIntoView({ block: "center" });
    found.classList.add("found");
  }

  $effect(() => {
    // Follow new messages/files while the view is open.
    void items.length;
    void conversation.id;
    // A message jumped to may arrive after the chat opens; draw back to it when it does.
    if (holding) untrack(() => (readingFrom = reveal(items, readingFrom, holding!)));
    queueMicrotask(() => {
      if (holding) showMessage(holding);
      else scroller?.scrollTo({ top: scroller.scrollHeight });
    });
  });

  $effect(() => {
    const id = jumpTo;
    if (!id) return;
    untrack(() => {
      clearTimeout(holdTimer);
      scroller?.querySelector(".found")?.classList.remove("found");
      holding = id;
      // It may be further back than what is drawn.
      pinned = false;
      readingFrom = reveal(items, readingFrom, id);
      requestAnimationFrame(() => showMessage(id));
      holdTimer = setTimeout(() => {
        scroller?.querySelector(".found")?.classList.remove("found");
        holding = null;
      }, 2_000);
      onjumped?.();
    });
  });
  onDestroy(() => clearTimeout(holdTimer));

  // Reading or restoring a draft must never cause an outbound preview request.
  const draftLink = $derived(firstLink(text));
  let draftCard = $state<LinkCard | null>(null);
  let removedLink = $state<string | null>(null);
  let linkFetch = $state.raw<AbortController | null>(null);

  function stopLinkFetch(): void {
    linkFetch?.abort();
    linkFetch = null;
  }

  $effect(() => {
    void chatId;
    void draftLink;
    void visible;
    void previewsEnabled;
    void timer;
    draftCard = null;
    removedLink = null;
    return stopLinkFetch;
  });

  async function requestPreview(): Promise<void> {
    const link = draftLink;
    if (!link || !visible || !previewsEnabled || linkFetch || timer) return;
    const controller = new AbortController();
    linkFetch = controller;
    try {
      const card = await onlinkpreview(link, controller.signal);
      if (!controller.signal.aborted && draftLink === link) draftCard = card;
    } finally {
      if (linkFetch === controller) linkFetch = null;
    }
  }

  function removeDraftLink(): void {
    removedLink = draftLink;
    stopLinkFetch();
    draftCard = null;
    composer?.focus();
  }

  const cleaned = new Map<string, string>();
  function formattedHtml(source: string): string {
    let safe = cleaned.get(source);
    if (safe === undefined) cleaned.set(source, (safe = renderRich(source)));
    return safe;
  }

  // Plain messages with typed code; null for the ones without any.
  const coded = new Map<string, string | null>();
  function typedCode(source: string): string | null {
    let html = coded.get(source);
    if (html === undefined) coded.set(source, (html = codeHtml(source)));
    return html;
  }

  function formattedFor(id: string, draft: string): string | null {
    const kept = formattedDrafts.get(id);
    return kept && kept.text === draft ? kept.html : null;
  }

  let html = $state<string | null>(untrack(() => formattedFor(conversation.id, conversation.draft ?? "")));
  let tooLong = $state(false);

  let sending = $state(false);
  let sendAttempt = 0;
  let draftRevision = 0;
  let moreOpen = $state(false);
  let moreButton = $state<HTMLButtonElement | null>(null);

  function draftChanged(value: string, formatted: string | null): void {
    draftRevision++;
    text = value;
    html = formatted;
    tooLong = false;
    if (formatted === null) formattedDrafts.delete(conversation.id);
    else formattedDrafts.set(conversation.id, { text: value, html: formatted });
    ondraft(value);
  }

  // The toolbar starts open with a mouse, closed on a touch screen, then as left.
  let toolbar = $state(
    untrack(() => {
      const saved = typeof localStorage === "undefined" ? null : localStorage.getItem(TOOLBAR_KEY);
      if (saved) return saved === "open";
      return typeof matchMedia !== "undefined" && matchMedia("(pointer: fine)").matches;
    }),
  );

  function toggleToolbar(): void {
    toolbar = !toolbar;
    try {
      localStorage.setItem(TOOLBAR_KEY, toolbar ? "open" : "closed");
    } catch {
      // It still opens and closes for this visit.
    }
  }

  // A paste too long for the box waits here until the person says what to do.
  let longPaste = $state<string | null>(null);
  const pasteSize = $derived(
    longPaste === null ? "" : `${longPaste.replace(/\n+$/, "").split("\n").length} lines, ${formatBytes(new TextEncoder().encode(longPaste).byteLength)}`,
  );
  const fileBlocked = $derived(
    !online ? `${conversation.nick} is offline, so a file cannot be offered yet.` : attachDisabled ? "Finish the current transfer first." : "",
  );

  async function sendPasteAsFile(): Promise<void> {
    const text = longPaste;
    if (text === null || fileBlocked) return;
    longPaste = null;
    // Kept if the offer fails, so nothing pasted is lost.
    if ((await onattach([pasteFile(text)], "picker")) === false) longPaste = text;
  }

  function pasteAsText(): void {
    const text = longPaste;
    longPaste = null;
    composer?.focus();
    if (text !== null) composer?.insertText(text);
  }

  async function submit(): Promise<void> {
    composer?.flushInput();
    const value = text;
    if (sending || value.trim().length === 0 || !canWrite) return;
    // Formatting on a very long message is left off rather than refusing the message.
    const formatted = html !== null && validRich(html) ? html : undefined;
    // Checked here so that what was typed is not lost to a refusal.
    if (!validMessageText(value)) {
      tooLong = true;
      return;
    }
    const attempt = ++sendAttempt;
    const revision = draftRevision;
    const id = chatId;
    const card = draftLink && draftLink !== removedLink ? draftCard ?? plainCard(draftLink) : undefined;
    sending = true;
    try {
      const accepted = await onsend(value, card, formatted);
      // A refusal leaves both the visible editor and the stored draft intact.
      if (!accepted || id !== chatId || attempt !== sendAttempt) return;
      composer?.flushInput();
      if (revision !== draftRevision) return;
      stopLinkFetch();
      improveOpen = false;
      composer?.setContent("");
      draftChanged("", null);
      onflushdraft();
    } finally {
      if (attempt === sendAttempt) sending = false;
    }
  }

  /** Tapping the message box on a phone swaps the picker for the keyboard. */
  function typeWithKeyboard(event: PointerEvent): void {
    moreOpen = false;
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
    // Pasted text is left alone, and an open dialog takes its own pastes.
    if (!canAttach || pasted.length === 0 || document.querySelector('[aria-modal="true"]')) return;
    event.preventDefault();
    onattach(pasted, "drop");
  }

  // File open in the full-screen viewer (picture, PDF, Markdown or text).
  let viewing = $state<{ file: FileRecord; blob: Blob; kind: "image" | "pdf" | "markdown" | "text" } | null>(null);

  function openViewer(file: FileRecord): void {
    const kind = previewKind(file);
    if (!opensInViewer(kind)) return;
    void onloadfile(file).then(
      (blob) => (blob ? (viewing = { file, blob, kind }) : ondownload(file.id)),
      // Saving says what is wrong.
      () => ondownload(file.id),
    );
  }

  // True while the history is scrolled to the end, so a picture or video
  // that finishes loading keeps the newest message in view.
  let pinned = true;

  function scrolled(): void {
    const el = scroller;
    if (!el) return;
    pinned = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (pinned) {
      if (!holding) readingFrom = null;
      return;
    }
    // Scrolled up: keep what is at the top where it is as new messages come in.
    readingFrom ??= items[start]?.key ?? null;
    if (el.scrollTop < 300) void showEarlier();
  }

  let addingEarlier = false;
  async function showEarlier(): Promise<void> {
    const el = scroller;
    if (!el || start === 0 || addingEarlier) return;
    addingEarlier = true;
    pinned = false;
    // Measured from the bottom, so what the person is reading stays put as rows are added above.
    const below = el.scrollHeight - el.scrollTop;
    readingFrom = earlier(items, start);
    await rendered();
    el.scrollTop = el.scrollHeight - below;
    addingEarlier = false;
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
    return `received by ${complete} of ${entries.length}`;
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
  <header class="chat-head flex items-center gap-1 sm:gap-3 border-b border-line px-3 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 md:px-5 md:pt-3 md:pb-3">
    <button
      class="icon-btn lg:hidden"
      onclick={onback}
      aria-label="Back to conversations"
    >
      <Icon name="back" size={20} />
    </button>
    <button type="button" class="flex min-w-0 flex-1 items-center gap-2 text-left sm:gap-3"
      onclick={() => group ? (groupInfoOpen = true) : (contactOpen = true)}
      aria-label={group ? `Group info: ${conversation.nick}` : `Contact info: ${conversation.nick}`}>
      {#if !group || conversation.avatar}
        <Avatar avatar={conversation.avatar} nick={conversation.nick} px={36} />
      {/if}
    <div class="min-w-0 flex-1">
      <div class="flex items-baseline gap-2">
        <span class="truncate text-base font-bold tracking-tight sm:text-xl">{group && !conversation.avatar ? "# " : ""}{conversation.nick}</span>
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
              {group.state === "ended"
                ? "This group has ended"
                : `${group.members.filter((m) => !m.left).length} people`}
            {:else}
              {online ? "Online" : "Offline"}
            {/if}
          </span>
        {/if}
      </div>
    </div>
    </button>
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
            class="floating absolute top-11 right-0 z-30 max-h-[65dvh] w-60 overflow-y-auto p-1.5 max-sm:-right-20"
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
      class="icon-btn {isPinned ? 'bg-surface-3 text-ink' : ''}"
      onclick={onpin}
      title={isPinned ? "Unpin chat" : "Pin chat"}
      aria-label={isPinned ? "Unpin chat" : "Pin chat"}
      aria-pressed={isPinned}
    >
      <Icon name="pin" size={18} />
    </button>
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
    <button class="icon-btn hidden sm:grid" aria-label="Conversation details" title="Conversation details"
      onclick={() => group ? (groupInfoOpen = true) : (contactOpen = true)}><Icon name="info" size={18} /></button>
  </header>

  {#if timer}
    <p class="flex items-center justify-center gap-1.5 border-b border-line bg-surface-1 px-3 py-1.5 text-center text-xs text-ink-dim">
      <Icon name="timer" size={13} stroke={2.2} />
      Messages disappear {disappearLabel(timer)} after delivery. They are not exported.
    </p>
  {/if}

  <div bind:this={scroller} class="flex-1 overflow-y-auto px-3 py-4 md:px-6" onscroll={scrolled}>
    {#if start > 0}
      <div class="mb-3 flex justify-center">
        <button type="button" class="btn" onclick={() => void showEarlier()}>Show earlier messages</button>
      </div>
    {/if}
    {#each rows as row (row.item.key)}
      {@const item = row.item}
      {#if row.showDate}
        <div class="date-rule my-4 flex items-center justify-center first:mt-0">
          <span class="px-3 py-1 text-xs font-semibold text-ink-dim">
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
        {:else if message.app?.t === "game-invite"}
          <div data-mid={message.id} class="mt-3 flex animate-fade justify-center">
            <GameCard invite={message} {messages} me={selfProfileId} nameOf={gameName} disabled={!canWrite || timer > 0} {onapp} />
          </div>
        {:else if message.app?.t === "poll" && group}
          <div data-mid={message.id} class="mt-3 flex animate-fade justify-center">
            <PollCard poll={message} {messages} members={group.members.map((m) => m.profileId)} me={selfProfileId} nameOf={gameName} disabled={!canWrite} {onapp} />
          </div>
        {:else}
          {@const bigEmoji = message.sticker || message.rich ? 0 : emojiOnlyCount(message.text)}
          {@const author = message.authorId ?? message.senderId}
          {@const name = out ? selfNick : group ? memberNick(author) : conversation.nick}
          {@const avatar = out ? selfAvatar : group ? group.members.find((m) => m.profileId === author)?.avatar : conversation.avatar}
          <div data-mid={message.id} class="timeline-entry group/msg relative flex min-w-0 gap-2.5" class:continued={row.joinPrev}>
            <div class="author-slot shrink-0">
              {#if !row.joinPrev}
                <Avatar nick={name} {avatar} px={38} />
              {:else}
                <span class="continuation-time text-ink-dim" title={clockTime(message.ts)}>{clockTime(message.ts)}</span>
              {/if}
            </div>
            <div class="min-w-0 flex-1">
              {#if !row.joinPrev}
                <div class="flex items-baseline gap-2">
                  <span class="truncate text-[15px] font-bold">{name}</span>
                  {#if !out && message.proof && deviceInfo[author]?.verified && deviceInfo[author]?.key === message.proof.key}
                    <span class="shrink-0 text-good" title="Signed by a device you verified" role="img" aria-label="Verified sender device"><Icon name="shield" size={15} /></span>
                  {/if}
                  <span class="shrink-0 text-xs text-ink-dim">{clockTime(message.ts)}</span>
                </div>
              {/if}
              <div class="flex min-w-0 items-end gap-1">
              <div class="min-w-0 flex-1">
              {#if message.sticker}
                <StickerView sticker={message.sticker} px={128} />
              {:else if bigEmoji > 0}
                <p class="leading-tight break-words whitespace-pre-wrap {bigEmoji === 1 ? 'text-5xl' : 'text-4xl'}">{message.text}</p>
              {:else}
                {#if message.rich}
                  <div class="rich message-copy break-words whitespace-pre-wrap" use:codeBlocks={codeContent(formattedHtml(message.rich), message)}></div>
                {:else if typedCode(message.text) !== null}
                  <div class="rich message-copy break-words whitespace-pre-wrap" use:codeBlocks={codeContent(typedCode(message.text)!, message)}></div>
                {:else}
                <p class="message-copy break-words whitespace-pre-wrap">
                  {#each linkify(message.text) as part, index (index)}{#if "href" in part}<a
                        href={part.href}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        class="underline underline-offset-2 break-all hover:opacity-80">{part.text}</a
                      >{:else}{part.text}{/if}{/each}
                </p>
                {/if}
                {#if message.link}
                  <div class="mt-1.5 mb-0.5 w-72 max-w-full">
                    <LinkCardView card={message.link} />
                  </div>
                {/if}
              {/if}
              </div>
              <span class="flex shrink-0 items-center gap-1 pb-0.5 text-ink-dim">
                {#if message.ttl}
                  <span title={`Disappears ${disappearLabel(message.ttl)} after delivery`} aria-label="Disappearing message">
                    <Icon name="timer" size={13} />
                  </span>
                {/if}
                {#if out}
                  <span title={messageState(message)} aria-label={messageState(message)} role="img">
                    <Icon name={tick(message)} size={15} stroke={2.2} />
                  </span>
                {/if}
              </span>
              </div>
              <div class="entry-actions">
                {#if !message.ttl && !message.sticker && message.text}
                  <button
                    type="button"
                    class="message-action rounded-md p-1 hover:bg-surface-2"
                    title="Save to notes"
                    aria-label="Save to notes"
                    onclick={() => onsavenote(message.text)}
                  >
                    <Icon name="note" size={13} />
                  </button>
                  {#if canWrite}
                    <button
                      type="button"
                      class="message-action rounded-md p-1 hover:bg-surface-2"
                      title="Reply"
                      aria-label="Reply"
                      onclick={() => reply(message)}
                    >
                      <Icon name="reply" size={13} />
                    </button>
                  {/if}
                {/if}
                {#if canWrite && timer === 0 && !message.ttl}
                  <button
                    type="button"
                    class="message-action rounded-md p-1 hover:bg-surface-2"
                    title="React"
                    aria-label="React"
                    aria-expanded={reactingTo === message.id}
                    onclick={() => (reactingTo = reactingTo === message.id ? null : message.id)}
                  >
                    <Icon name="smile" size={13} />
                  </button>
                {/if}
              </div>
            </div>
          </div>
          {#if canWrite && timer === 0 && !message.ttl && reactingTo === message.id}
            <div class="timeline-indent mt-1 flex flex-wrap gap-1" role="group" aria-label="Pick a reaction">
              {#each REACTIONS as emoji (emoji)}
                <button type="button" class="grid size-9 place-items-center rounded-full bg-surface-2 text-lg hover:bg-surface-3 max-sm:size-11" aria-label="React {emoji}" onclick={() => react(message, emoji)}>{emoji}</button>
              {/each}
            </div>
          {/if}
          {#if !message.ttl && reactions.has(message.id)}
            <div class="timeline-indent mt-1 flex flex-wrap gap-1">
              {#each reactions.get(message.id)! as reaction (reaction.emoji)}
                {@const mine = reaction.who.includes(selfProfileId)}
                {@const names = reaction.who.map((id) => (id === selfProfileId ? "You" : gameName(id))).join(", ")}
                <button
                  type="button"
                  class="reaction rounded-full border bg-surface-1 px-2 py-0.5 text-xs tabular-nums {mine ? 'border-ink font-bold' : 'border-line-strong'}"
                  title={names}
                  aria-label="{reaction.emoji} {names}"
                  aria-pressed={mine}
                  disabled={!canWrite || timer > 0}
                  onclick={() => react(message, reaction.emoji)}>{reaction.emoji} {reaction.who.length}</button>
              {/each}
            </div>
          {/if}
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
        {@const kind = file.state === "complete" && (file.blob || file.saved) ? previewKind(file) : null}
        <div class="timeline-indent mt-3 flex animate-fade flex-col items-start">
          <span class="mb-1 text-xs text-ink-dim">{file.direction === "out" ? selfNick : group && file.authorId ? memberNick(file.authorId) : conversation.nick} · {clockTime(file.createdAt)}</span>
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
            {#if kind}
              <FilePreview load={() => onloadfile(file)} name={file.name} {kind} onopen={() => openViewer(file)} onload={mediaLoaded} />
            {/if}
            {#if active.has(file.state)}
              <div class="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-3"
                role="progressbar" aria-label={file.name}
                aria-valuenow={Math.min(100, Math.round(file.progress * 100 / Math.max(1, file.size)))}>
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
              {#if kind === "pdf" || kind === "markdown" || kind === "text"}
                <button class="btn btn-secondary btn-sm" onclick={() => openViewer(file)}>
                  <Icon name="expand" size={14} /> Open
                </button>
              {/if}
              {#if canSave(file)}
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

  <div bind:offsetHeight={footHeight} class="chat-foot px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-5">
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
    {#if draftLink && draftLink !== removedLink && previewsEnabled && !timer}
      <div class="mb-2 flex items-start gap-2" aria-live="polite">
        <div class="min-w-0 flex-1">
          {#if draftCard}
            <LinkCardView card={draftCard} compact />
          {:else if linkFetch}
            <p class="break-all text-xs text-ink-dim">Getting a preview of {plainCard(draftLink).site}…</p>
          {:else}
            <div class="flex flex-wrap items-center gap-2">
              <button type="button" class="btn btn-secondary btn-sm" aria-label="Get link preview" onclick={requestPreview}>Get link preview</button>
              <span class="min-w-0 flex-1 basis-44 text-xs text-ink-dim">
                Shares the URL, including query parameters, with the server and website.
              </span>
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
    {#if toolsOpen}
      {#key conversation.id}
        {#await screens.devTools() then m}
          <m.default
            draft={text}
            onput={putResult}
            onexplain={explainable ? explain : undefined}
            onclose={() => {
              toolsOpen = false;
              composer?.focus();
            }}
          />
        {:catch}
          <LoadFailed />
        {/await}
      {/key}
    {/if}
    {#if explaining}
      {#key explaining}
        {#await screens.explain() then m}
          <m.default {ai} text={explaining.text} onclose={() => (explaining = null)} />
        {:catch}
          <LoadFailed />
        {/await}
      {/key}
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
              composer?.focus();
            }}
            onsettings={onaisettings}
          />
        {:catch}
          <LoadFailed />
        {/await}
      {/key}
    {/if}
    {#if pollOpen && group}
      <PollPanel {onapp} onclose={() => (pollOpen = false)} />
    {/if}
    {#if playOpen}
      <GamePanel
        opponents={group
          ? group.members.filter((m) => m.profileId !== selfProfileId && !m.left).map((m) => ({ id: m.profileId, nick: m.nick }))
          : [{ id: conversation.peerId, nick: conversation.nick }]}
        timerOn={timer > 0}
        {onapp}
        {onsend}
        onclose={() => (playOpen = false)}
      />
    {/if}
    {#if longPaste !== null}
      <div class="card mb-2 space-y-2 bg-surface-1 p-3" role="group" aria-label="Long paste">
        <p class="text-sm">That is a long paste: <span class="font-semibold">{pasteSize}</span>.</p>
        {#if fileBlocked}<p class="text-xs text-warn">{fileBlocked}</p>{/if}
        <div class="flex flex-wrap gap-2">
          <button type="button" class="btn btn-primary btn-sm" disabled={fileBlocked !== ""} onclick={sendPasteAsFile}>
            <Icon name="file" size={14} /> Send as a file
          </button>
          <button type="button" class="btn btn-secondary btn-sm" onclick={pasteAsText}>Paste as text</button>
          <button type="button" class="btn btn-ghost btn-sm" onclick={() => (longPaste = null)}>Discard</button>
        </div>
      </div>
    {/if}
    {#if tooLong}
      <p class="mb-2 text-xs text-bad" role="alert">That message is too big to send. Send it in parts.</p>
    {/if}
    <div class="composer relative rounded-xl border border-line-strong bg-surface-1 focus-within:border-ink-faint">
        <Composer
          bind:this={composer}
          {toolbar}
          disabled={!canWrite}
          placeholder={canWrite ? `Message ${group ? "#" : ""}${conversation.nick}` : group?.state === "unavailable" ? "Group unavailable" : "This group has ended"}
          initialText={text}
          initialHtml={html}
          onchange={(value, formatted) => {
            draftChanged(value, formatted);
            ontyping();
          }}
          onsubmit={submit}
          onescape={() => (pickerOpen = false)}
          onpointerdown={typeWithKeyboard}
          onlongpaste={(value) => (longPaste = value)}
        />
      <div class="flex items-center gap-1 px-1.5 pb-1.5">
        <input bind:this={fileInput} type="file" multiple={!group} class="hidden" onchange={pick} />
        <button
          class="icon-btn size-10 rounded-full max-sm:size-11"
          disabled={!online || attachDisabled}
          title={attachDisabled ? "Finish the current transfer first" : "Send a file"}
          onclick={() => fileInput?.click()}
          aria-label="Attach file"
        >
          <Icon name="paperclip" size={20} />
        </button>
        <button
          bind:this={pickerButton}
          class="icon-btn size-10 rounded-full max-sm:size-11"
          disabled={!canWrite}
          title="Emoji and stickers"
          aria-label="Emoji and stickers"
          aria-expanded={pickerOpen}
          aria-haspopup="dialog"
          onclick={() => {
            pickerOpen = !pickerOpen;
            // The keyboard button means "back to typing".
            if (!pickerOpen) composer?.focus();
          }}
        >
          <Icon name={pickerOpen ? "keyboard" : "smile"} size={20} />
        </button>
        <button
          class="icon-btn size-10 rounded-full max-sm:size-11"
          disabled={!canWrite}
          title={toolbar ? "Hide formatting" : "Formatting"}
          aria-label="Formatting options"
          aria-expanded={toolbar}
          onclick={toggleToolbar}
        >
          <Icon name="format" size={20} />
        </button>
        <button
          bind:this={moreButton}
          type="button"
          class="icon-btn size-11 rounded-full md:hidden"
          aria-label="More actions"
          aria-controls="composer-actions"
          aria-expanded={moreOpen}
          onclick={() => (moreOpen = !moreOpen)}
        >
          <Icon name="plus" size={20} />
        </button>
        <div id="composer-actions" class="composer-actions" class:expanded={moreOpen}>
          <button
            class="icon-btn size-10 rounded-full max-sm:size-11"
            disabled={!canWrite}
            title="Developer tools"
            aria-label="Developer tools"
            aria-expanded={toolsOpen}
            onclick={() => {
              moreOpen = false;
              toolsOpen = !toolsOpen;
              improveOpen = false;
              explaining = null;
            }}
          >
            <Icon name="braces" size={20} />
              <span class="text-xs md:hidden">Tools</span>
          </button>
          <button
            class="icon-btn size-10 rounded-full max-sm:size-11"
            disabled={!canWrite}
            title="Play a game"
            aria-label="Play a game"
            aria-expanded={playOpen}
            onclick={() => {
              moreOpen = false;
              playOpen = !playOpen;
              pollOpen = false;
            }}
          >
            <Icon name="game" size={20} />
              <span class="text-xs md:hidden">Games</span>
          </button>
          {#if group}
            <button
              class="icon-btn size-10 rounded-full max-sm:size-11"
              disabled={!canWrite}
              title="Start a poll"
              aria-label="Start a poll"
              aria-expanded={pollOpen}
              onclick={() => {
                moreOpen = false;
                pollOpen = !pollOpen;
                playOpen = false;
              }}
            >
              <Icon name="poll" size={20} />
              <span class="text-xs md:hidden">Poll</span>
            </button>
          {/if}
          {#if aiOffered}
            <button
              class="icon-btn size-10 rounded-full max-sm:size-11"
              disabled={!canWrite || (text.trim() === "" && !improveOpen)}
              title={text.trim() === "" ? "Type a message first" : "Improve my draft"}
              aria-label="Improve my draft"
              aria-expanded={improveOpen}
              onclick={() => {
                moreOpen = false;
                improveOpen = !improveOpen;
                toolsOpen = false;
                explaining = null;
              }}
            >
              <Icon name="sparkles" size={20} />
              <span class="text-xs md:hidden">Improve</span>
            </button>
          {/if}
        </div>
        <button
          class="ml-auto grid h-9 w-12 shrink-0 place-items-center rounded-lg max-sm:h-11 bg-accent text-accent-ink transition-[opacity,scale] hover:opacity-85 active:scale-95 disabled:bg-surface-2 disabled:text-ink-faint"
          disabled={sending || !canWrite || text.trim().length === 0}
          onmousedown={(event) => event.preventDefault()}
          onclick={submit}
          aria-label="Send message"
          title="Send (Enter)"
        >
          <Icon name="send" size={20} stroke={2.2} />
        </button>
      </div>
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

{#if contactOpen && !group}
  <div class="scrim details-drawer" role="presentation">
    <div class="dialog w-full max-w-sm space-y-5 p-6" use:modalFocus role="dialog" aria-modal="true" aria-labelledby="contact-title">
      <div class="flex items-center justify-between gap-3">
        <h2 id="contact-title" class="text-lg font-bold">Conversation details</h2>
        <button class="icon-btn" aria-label="Close" onclick={() => (contactOpen = false)}><Icon name="x" size={18} /></button>
      </div>
      <div class="flex items-center gap-3">
        <Avatar avatar={conversation.avatar} nick={conversation.nick} px={52} />
        <div class="min-w-0">
          <p class="truncate font-bold">{conversation.nick}</p>
          <p class="flex items-center gap-2 text-sm text-ink-dim"><StatusDot {online} size={9} />{online ? "Online" : "Offline"}</p>
        </div>
      </div>
      <p class="text-sm text-ink-dim">Compare device codes in People before sharing a private file.</p>
      <div class="border-t border-line pt-4">
        <h3 class="font-semibold">Shared files</h3>
        {#each files.filter((f) => f.state === "complete") as file (file.id)}
          <div class="mt-3 flex items-center gap-2 text-sm">
            <Icon name={fileIcon(file)} size={16} />
            <span class="min-w-0 flex-1 truncate" title={file.name}>{file.name}</span>
            {#if canSave(file)}<button class="btn btn-sm btn-secondary" onclick={() => ondownload(file.id)}>Save</button>{/if}
          </div>
        {:else}
          <p class="mt-2 text-sm text-ink-dim">No completed transfers yet.</p>
        {/each}
      </div>
    </div>
  </div>
{/if}

{#if groupInfoOpen && group && ongroupinfo}
  <GroupInfo {group} {selfProfileId} onsave={ongroupinfo} onclose={() => (groupInfoOpen = false)} />
{/if}


<style>
  .composer-actions {
    display: contents;
  }
  .message-action {
    display: inline-grid;
    place-items: center;
    min-width: 1.5rem;
    min-height: 1.5rem;
  }
  @media (pointer: coarse) {
    .message-action {
      min-width: 2.25rem;
      min-height: 2.25rem;
      opacity: 0.85;
    }
  }
  @media (width < 48rem) {
    .composer-actions {
      display: none;
    }
    .composer-actions.expanded {
      display: grid;
      grid-auto-flow: column;
      grid-auto-columns: minmax(0, 1fr);
      position: absolute;
      inset: auto 0 calc(100% + 0.5rem);
      z-index: 10;
      gap: 0.25rem;
      padding: 0.5rem;
      background: var(--color-surface-1);
      border: 1px solid var(--color-line-strong);
      border-radius: 1rem;
      box-shadow: 0 6px 22px #0002;
    }
    .composer-actions .icon-btn {
      display: grid;
      justify-items: center;
      align-content: center;
      width: 100%;
      height: 3.5rem;
      gap: 0.25rem;
      border-radius: 0.75rem;
    }
  }
</style>
