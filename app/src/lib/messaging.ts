import type { DeviceIdentity } from "./device-identity.ts";
// Durable direct messaging (plan §9 Phase 2).
//
// Contract implemented here:
// - outgoing record is persisted BEFORE the frame is sent;
// - sent → delivered only on receiver ack, which the receiver sends only
//   after its own durable write;
// - ack timeout (10 s) marks failed; manual retry reuses the message id;
// - duplicate ids are idempotent and re-acknowledged;
// - no read receipts.
//
// Offline delivery (0.5 phase 3): a message written while the other person
// is offline is stored as "queued" and sent, in order and with its original
// id, as soon as their identity handshake arrives in whatever room both are
// in. A connection lost before the ack, or a reload, puts unacknowledged
// messages back in the queue: resending is safe because receivers dedupe by
// id and re-ack. Queued messages can be cancelled. Groups are not queued.
//
// Disappearing messages (0.5 phase 7): each direct chat has a timer. A
// change is sent as a timer notice (a msg with `timer` and `timerVersion`,
// queued and acknowledged like text); the higher version wins and a tie goes
// to the larger profile id, so both sides settle on the same setting.
// Messages written while a timer is on carry it as `ttl`. The countdown
// starts at delivery: on receipt for the receiver, on the ack for the
// sender. Due messages become tombstones (see storage `expire`), swept at
// start-up and by a timer set for the next expiry.

import type { Profile } from "./profile.ts";
import { randomId } from "./profile.ts";
import type { ChatStorage, Conversation, MessageRecord } from "./storage.ts";
import { byMessageOrder } from "./idb-storage.ts";
import { PieceAssembler, pieceFrames } from "./pieces.ts";
import {
  conversationIdFor,
  decodeFrame,
  encodeFrame,
  parseLinkCard,
  parseSticker,
  disappearLabel,
  validMessageText, validRich,
  validTimer,
  validTtl,
  type AckFrame,
  type LinkCard,
  type Sticker,
  type HelloFrame,
  type MessageFrame,
} from "./wire.ts";
import { isSilent, parseApp, reactionText, type AppPayload } from "./app-message.ts";
import { invitePreview, ownStepPreview, stepNotice } from "./games.ts";

export interface MessageTransport {
  isOpen(peerId: string): boolean;
  send(peerId: string, data: string): boolean;
  /** The link is kept, but the server has lost the person: they may be asleep. */
  isAway?(peerId: string): boolean;
}

export interface RemotePeer {
  peerId: string;
  profileId: string;
  nick: string;
  avatar: string;
}

export interface MessengerEvents {
  onChange?: () => void;
  onMessage?: (message: MessageRecord, conversation: Conversation) => void;
  onTyping?: (conversationId: string, typing: boolean) => void;
  onPeerReady?: (peer: RemotePeer) => void;
  onPeerGone?: (peer: RemotePeer) => void;
  onStorageError?: (operation: string, error: unknown) => void;
  onNotice?: (text: string) => void;
  /** Disappearing messages or files were removed. */
  onExpired?: () => void;
}

export interface MessengerOptions {
  storage: ChatStorage;
  identity?: DeviceIdentity;
  profile: Profile;
  room: string;
  transport: MessageTransport;
  events?: MessengerEvents;
  now?: () => number;
  ackTimeoutMs?: number;
  typingThrottleMs?: number;
  typingTtlMs?: number;
}

const PREVIEW_MAX = 120;
/** Most messages that may wait for one person at a time. */
export const QUEUE_MAX_PER_CHAT = 100;

function preview(text: string, sticker?: Sticker): string {
  if (sticker) return "Sticker";
  return text.length > PREVIEW_MAX ? `${text.slice(0, PREVIEW_MAX - 1)}…` : text;
}

export function timerNoticeText(timer: number): string {
  return timer === 0 ? "Disappearing messages off" : `Disappearing messages: ${disappearLabel(timer)}`;
}

export function previewOf(message: MessageRecord): string {
  if (message.expired) return "";
  if (message.timer !== undefined) return timerNoticeText(message.timer);
  return invitePreview(message.app) ?? preview(message.text, message.sticker);
}

/** Longest single setTimeout delay. */
const TIMEOUT_MAX = 2 ** 31 - 1;

export class Messenger {
  readonly storage: ChatStorage;
  private readonly identity?: DeviceIdentity;
  profile: Profile;
  room: string;
  private readonly transport: MessageTransport;
  private readonly events: MessengerEvents;
  private readonly now: () => number;
  private readonly ackTimeoutMs: number;
  private readonly typingThrottleMs: number;
  private readonly typingTtlMs: number;

  private conversations = new Map<string, Conversation>();
  private messages = new Map<string, MessageRecord[]>();
  private peers = new Map<string, RemotePeer>();
  private profileToPeer = new Map<string, string>();
  /** Links on which we have already answered a hello with our own (see handleHello). */
  private greeted = new Set<string>();
  private ackTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private typingSentAt = new Map<string, number>();
  private generations = new Map<string, number>();
  private globalGeneration = 0;
  private active: string | null = null;
  /** Queued messages whose durable write has not finished: not sendable yet. */
  private persisting = new Set<string>();
  private sweepTimer: ReturnType<typeof setTimeout> | null = null;
  private sweepAt = Number.POSITIVE_INFINITY;
  private disposed = false;
  private readonly pieces = new PieceAssembler<MessageFrame>(() => this.now());

  constructor(options: MessengerOptions) {
    this.storage = options.storage;
    this.identity = options.identity;
    this.profile = options.profile;
    this.room = options.room;
    this.transport = options.transport;
    this.events = options.events ?? {};
    this.now = options.now ?? (() => Date.now());
    this.ackTimeoutMs = options.ackTimeoutMs ?? 10_000;
    this.typingThrottleMs = options.typingThrottleMs ?? 1_500;
    this.typingTtlMs = options.typingTtlMs ?? 4_000;
  }

  async init(): Promise<void> {
    const conversations = await this.storage.listConversations();
    for (const conversation of conversations) {
      this.conversations.set(conversation.id, conversation);
      const messages = await this.storage.listMessages(conversation.id);
      // Anything unacknowledged at reload goes back in the queue: it is sent
      // again (same id) when the person is next connected, never shown as
      // delivered without an ack.
      for (const message of messages) {
        if (this.identity && message.direction === "out" && message.senderId === this.profile.id &&
            !message.expired && message.state !== "delivered" && message.state !== "failed")
          message.proof = await this.identity.signMessage("msg", this.room, message);
        if (message.direction === "out" && (message.state === "pending" || message.state === "sent")) {
          message.state = "queued";
          message.error = undefined;
          await this.storage.patchMessage(message.id, { state: "queued", error: undefined });
        }
      }
      this.messages.set(conversation.id, messages);
    }
    // Anything that came due while the app was closed goes before it is shown.
    await this.sweep();
    this.emitChange();
  }

  listConversations(): Conversation[] {
    return [...this.conversations.values()].sort(
      (a, b) => b.lastMessageAt - a.lastMessageAt || b.updatedAt - a.updatedAt,
    );
  }

  getConversation(id: string): Conversation | undefined {
    return this.conversations.get(id);
  }

  /** Messages to show: disappeared ones are left out. */
  getMessages(conversationId: string): MessageRecord[] {
    return (this.messages.get(conversationId) ?? []).filter((m) => !m.expired).sort(byMessageOrder);
  }

  getPeer(peerId: string): RemotePeer | undefined {
    return this.peers.get(peerId);
  }

  peerIdForConversation(conversationId: string): string | undefined {
    const conversation = this.conversations.get(conversationId);
    if (!conversation) return undefined;
    return this.profileToPeer.get(conversation.peerId);
  }

  isPeerOnline(conversationId: string): boolean {
    const peerId = this.peerIdForConversation(conversationId);
    return peerId !== undefined && this.transport.isOpen(peerId);
  }

  isTyping(conversationId: string): boolean {
    return this.typingTimers.has(conversationId);
  }

  /** Create/open a direct conversation keyed by persistent profile ids. */
  async openDirect(profileId: string, nick: string, avatar = ""): Promise<Conversation> {
    if (profileId === this.profile.id) throw new Error("cannot chat with yourself");
    const id = conversationIdFor(this.profile.id, profileId);
    this.generations.delete(id);
    const existing = this.conversations.get(id);
    if (existing) {
      const updated = { ...existing, nick, avatar, room: this.room };
      this.conversations.set(id, updated);
      await this.storage.putConversation(updated);
      this.emitChange();
      return updated;
    }
    const now = this.now();
    const conversation: Conversation = {
      id,
      peerId: profileId,
      nick,
      avatar,
      room: this.room,
      createdAt: now,
      updatedAt: now,
      lastMessageAt: now,
      lastPreview: "",
      unread: 0,
      draft: "",
    };
    this.conversations.set(id, conversation);
    this.messages.set(id, []);
    await this.storage.putConversation(conversation);
    this.emitChange();
    return conversation;
  }

  async setActive(conversationId: string | null): Promise<void> {
    this.active = conversationId;
    if (!conversationId) return;
    const conversation = this.conversations.get(conversationId);
    if (conversation && conversation.unread > 0) {
      const updated = { ...conversation, unread: 0 };
      this.conversations.set(conversationId, updated);
      await this.storage.patchConversation(conversationId, { unread: 0 });
      this.emitChange();
    }
  }

  async setPinned(conversationId: string, pinnedAt: number | undefined): Promise<void> {
    const conversation = this.conversations.get(conversationId);
    if (!conversation) return;
    this.conversations.set(conversationId, { ...conversation, pinnedAt });
    this.emitChange();
    await this.storage.patchConversation(conversationId, { pinnedAt });
  }

  async setDraft(conversationId: string, draft: string): Promise<void> {
    const conversation = this.conversations.get(conversationId);
    if (!conversation) return;
    const updated = { ...conversation, draft, updatedAt: this.now() };
    this.conversations.set(conversationId, updated);
    await this.storage.patchConversation(conversationId, { draft, updatedAt: updated.updatedAt });
  }

  private nextSeq(conversationId: string): number {
    const list = this.messages.get(conversationId) ?? [];
    let max = -1;
    for (const message of list) {
      if (message.direction === "out") max = Math.max(max, message.seq);
    }
    return max + 1;
  }

  private generation(conversationId: string): number {
    return this.generations.get(conversationId) ?? 0;
  }

  /** Send a sticker: a message with empty text. Queued like text when offline. */
  sendSticker(conversationId: string, sticker: Sticker): Promise<MessageRecord> {
    return this.sendText(conversationId, "", { sticker });
  }

  /**
   * Send text, or a sticker (`options.sticker`, text ignored). A link card
   * (`options.link`) rides along with text that contains its link.
   */
  async sendText(
    conversationId: string,
    text: string,
    options: { sticker?: Sticker; link?: LinkCard; rich?: string; app?: AppPayload } = {},
  ): Promise<MessageRecord> {
    let { sticker, link, rich } = options;
    const app = options.app === undefined ? undefined : parseApp(options.app);
    if (app === null) throw new Error("invalid app message");
    const conversation = this.conversations.get(conversationId);
    if (!conversation) throw new Error("unknown conversation");
    if (sticker !== undefined) {
      const clean = parseSticker(sticker);
      if (!clean) throw new Error("invalid sticker");
      sticker = clean;
      text = "";
      link = undefined;
      rich = undefined;
    } else if (text.trim().length === 0) throw new Error("message is empty");
    if (link !== undefined) {
      const clean = parseLinkCard(link);
      if (!clean) throw new Error("invalid link card");
      link = clean;
    }
    if (!validMessageText(text)) throw new Error("That message is too big to send.");
    if (rich !== undefined && !validRich(rich)) throw new Error("message formatting is too large");
    const peerId = this.profileToPeer.get(conversation.peerId);
    const online = peerId !== undefined && this.transport.isOpen(peerId);
    if (!online && this.queuedCount(conversationId) >= QUEUE_MAX_PER_CHAT) {
      throw new Error(`${QUEUE_MAX_PER_CHAT} messages are already waiting for ${conversation.nick}`);
    }

    const now = this.now();
    if (app?.t === "react") {
      const target = this.messages.get(conversationId)?.find((m) => m.id === app.m);
      if (target?.ttl || target?.expired) throw new Error("Disappearing messages cannot be reacted to.");
      text = reactionText(app.e);
    }
    const ttl = validTtl(conversation.disappearAfter) ? conversation.disappearAfter : undefined;
    if (app && ttl) throw new Error("Turn off disappearing messages to play or poll here.");
    const message: MessageRecord = {
      id: randomId(),
      conversationId,
      direction: "out",
      senderId: this.profile.id,
      seq: this.nextSeq(conversationId),
      ts: now,
      text,
      state: online ? "pending" : "queued",
      ...(sticker ? { sticker } : {}),
      ...(link ? { link } : {}),
      ...(rich ? { rich } : {}),
      ...(ttl ? { ttl } : {}),
      ...(app ? { app } : {}),
    };
    const own = isSilent(message) ? ownStepPreview(conversation.lastPreview, this.messages.get(conversationId) ?? [], message, this.profile.id) : null;
    const updatedConversation: Conversation = isSilent(message)
      ? own ? { ...conversation, lastPreview: own } : conversation
      : { ...conversation, updatedAt: now, lastMessageAt: now, lastPreview: invitePreview(app) ?? preview(text, sticker) };
    return this.dispatch(conversationId, message, updatedConversation);
  }

  /** The chat's disappearing-message timer, in ms (0 = off). */
  timerFor(conversationId: string): number {
    const value = this.conversations.get(conversationId)?.disappearAfter;
    return validTtl(value) ? value : 0;
  }

  /**
   * Set the disappearing-message timer for a direct chat (0 = off) and tell
   * the other person with a timer notice. Queued like text when they are
   * offline. Returns the notice, or undefined if nothing changed.
   */
  async setTimer(conversationId: string, after: number): Promise<MessageRecord | undefined> {
    if (!validTimer(after)) throw new Error("unsupported timer");
    const conversation = this.conversations.get(conversationId);
    if (!conversation) throw new Error("unknown conversation");
    if (this.timerFor(conversationId) === after) return undefined;
    const online = this.isPeerOnline(conversationId);
    if (!online && this.queuedCount(conversationId) >= QUEUE_MAX_PER_CHAT) {
      throw new Error(`${QUEUE_MAX_PER_CHAT} messages are already waiting for ${conversation.nick}`);
    }
    const now = this.now();
    const timerVersion = (conversation.timerVersion ?? 0) + 1;
    const message: MessageRecord = {
      id: randomId(),
      conversationId,
      direction: "out",
      senderId: this.profile.id,
      seq: this.nextSeq(conversationId),
      ts: now,
      text: "",
      state: online ? "pending" : "queued",
      timer: after,
      timerVersion,
    };
    const updatedConversation: Conversation = {
      ...conversation,
      disappearAfter: after,
      timerVersion,
      timerBy: this.profile.id,
      updatedAt: now,
      lastMessageAt: now,
      lastPreview: timerNoticeText(after),
    };
    return this.dispatch(conversationId, message, updatedConversation);
  }

  /** Store a new outgoing message, then send it or leave it queued. */
  private async dispatch(
    conversationId: string,
    message: MessageRecord,
    updatedConversation: Conversation,
  ): Promise<MessageRecord> {
    const previous = this.conversations.get(conversationId);
    this.upsertMessage(message);
    this.conversations.set(conversationId, updatedConversation);
    const generation = this.globalGeneration + this.generation(conversationId);
    this.persisting.add(message.id);
    this.emitChange();

    try {
      if (this.identity) message.proof = await this.identity.signMessage("msg", this.room, message);
      if (generation !== this.globalGeneration + this.generation(conversationId)) return message;
      await this.storage.saveOutgoing(message, updatedConversation);
    } catch (error) {
      message.state = "failed";
      message.error = "storage";
      // The editor retains the draft. A second Retry button would point
      // at a record that does not exist and could send the same text twice.
      const list = this.messages.get(conversationId);
      if (list) this.messages.set(conversationId, list.filter((m) => m !== message));
      if (previous && this.conversations.get(conversationId) === updatedConversation) {
        this.conversations.set(conversationId, previous);
      }
      this.events.onStorageError?.("saveOutgoing", error);
      this.emitChange();
      return message;
    } finally {
      this.persisting.delete(message.id);
    }
    if (generation !== this.globalGeneration + this.generation(conversationId)) return message;
    // Online or not when it was written, whatever is queued for this person
    // goes out now if they are connected, oldest first.
    if (message.state === "queued") {
      this.flushQueue(conversationId);
      return message;
    }
    if (message.state !== "pending") return message;
    this.sendFrame(conversationId, message);
    return message;
  }

  private queuedCount(conversationId: string): number {
    return (this.messages.get(conversationId) ?? []).filter((m) => m.direction === "out" && m.state === "queued").length;
  }

  /** Messages waiting for this person, oldest first. */
  queued(conversationId: string): MessageRecord[] {
    return (this.messages.get(conversationId) ?? [])
      .filter((m) => m.direction === "out" && m.state === "queued")
      .sort((a, b) => a.seq - b.seq);
  }

  /**
   * Send a stored message, stamped for the current room. The state moves to
   * "sent" (or "queued" again if the channel is gone) without awaiting
   * anything first, so frames go out in the order of the calls.
   */
  private sendFrame(conversationId: string, message: MessageRecord): void {
    const conversation = this.conversations.get(conversationId);
    const peerId = conversation ? this.profileToPeer.get(conversation.peerId) : undefined;
    const frame: MessageFrame = {
      v: 1,
      kind: "msg",
      room: this.room,
      conversationId,
      sender: this.profile.id,
      id: message.id,
      ts: message.ts,
      seq: message.seq,
      text: message.app?.t === "react" ? reactionText(message.app.e) : message.text,
      ...(message.proof ? { proof: message.proof } : {}),
      ...(message.sticker ? { sticker: message.sticker } : {}),
      ...(message.link ? { link: message.link } : {}),
      ...(message.rich ? { rich: message.rich } : {}),
      ...(message.ttl ? { ttl: message.ttl } : {}),
      ...(message.timer !== undefined ? { timer: message.timer, timerVersion: message.timerVersion } : {}),
      ...(message.app ? { app: message.app } : {}),
    };
    // A long message goes in pieces; the first carries the extras, the rest only what identifies it.
    const frames = pieceFrames(frame, ({ rich: _r, link: _l, ttl: _t, ...plain }) => plain);
    let sent = peerId !== undefined && this.transport.isOpen(peerId);
    for (const piece of frames) sent = sent && this.transport.send(peerId!, encodeFrame(piece));
    void this.markSent(message, sent);
  }

  /** Send everything queued for this conversation's person, if they are connected. */
  flushQueue(conversationId: string): void {
    const conversation = this.conversations.get(conversationId);
    const peerId = conversation ? this.profileToPeer.get(conversation.peerId) : undefined;
    if (!peerId || !this.transport.isOpen(peerId)) return;
    for (const message of this.queued(conversationId)) {
      if (this.persisting.has(message.id)) continue; // flushed when its write completes
      message.state = "pending";
      message.error = undefined;
      this.sendFrame(conversationId, message);
    }
    this.emitChange();
  }

  /** Withdraw a message that is still waiting; it was never sent. */
  async cancelQueued(messageId: string): Promise<boolean> {
    const found = this.findMessage(messageId);
    if (!found || found.message.direction !== "out" || found.message.state !== "queued") return false;
    if (this.persisting.has(messageId)) return false;
    const { conversationId } = found;
    const list = (this.messages.get(conversationId) ?? []).filter((m) => m.id !== messageId);
    this.messages.set(conversationId, list);
    try {
      await this.storage.deleteMessage(messageId);
    } catch (error) {
      this.events.onStorageError?.("deleteMessage", error);
    }
    await this.refreshPreview(conversationId);
    this.emitChange();
    return true;
  }

  /** Point the chat list preview at the last message still shown. */
  private async refreshPreview(conversationId: string): Promise<void> {
    const conversation = this.conversations.get(conversationId);
    if (!conversation) return;
    const last = (this.messages.get(conversationId) ?? []).filter((m) => !m.expired && !isSilent(m)).sort(byMessageOrder).at(-1);
    const lastPreview = last ? previewOf(last) : "";
    if (conversation.lastPreview === lastPreview) return;
    this.conversations.set(conversationId, { ...conversation, lastPreview });
    await this.storage.patchConversation(conversationId, { lastPreview }).catch((error: unknown) => {
      this.events.onStorageError?.("patchConversation", error);
    });
  }

  /**
   * Remove disappearing messages and files that are due, then set a timer
   * for the next one. Safe to call at any time.
   */
  async sweep(): Promise<void> {
    if (this.disposed) return;
    let result;
    try {
      result = await this.storage.expire(this.now());
    } catch (error) {
      this.events.onStorageError?.("expire", error);
      this.scheduleSweep(this.now() + 60_000);
      return;
    }
    const touched = new Set<string>();
    for (const gone of result.messages) {
      const list = this.messages.get(gone.conversationId);
      if (!list) continue;
      const index = list.findIndex((m) => m.id === gone.id);
      if (index >= 0) list[index] = gone;
      touched.add(gone.conversationId);
    }
    for (const conversationId of touched) await this.refreshPreview(conversationId);
    if (result.messages.length > 0 || result.files.length > 0) {
      this.events.onExpired?.();
      this.emitChange();
    }
    let next: number | undefined;
    try {
      next = await this.storage.nextExpiry();
    } catch (error) {
      this.events.onStorageError?.("nextExpiry", error);
      next = this.now() + 60_000;
    }
    this.scheduleSweep(next);
  }

  /** Make sure a sweep runs by `at` (local time). */
  scheduleSweep(at: number | undefined): void {
    if (at === undefined || this.disposed) return;
    if (this.sweepTimer && at >= this.sweepAt) return;
    if (this.sweepTimer) clearTimeout(this.sweepTimer);
    this.sweepAt = at;
    const delay = Math.min(Math.max(at - this.now(), 0) + 25, TIMEOUT_MAX);
    this.sweepTimer = setTimeout(() => {
      this.sweepTimer = null;
      this.sweepAt = Number.POSITIVE_INFINITY;
      void this.sweep();
    }, delay);
  }

  private async markSent(message: MessageRecord, sent: boolean): Promise<void> {
    if (!sent) {
      // The channel went away under us: wait for the person to come back.
      if (message.state === "pending") {
        message.state = "queued";
        message.error = undefined;
        await this.persistPatch(message.id, { state: "queued", error: undefined });
      }
      this.emitChange();
      return;
    }
    // The ack can arrive synchronously with a fast transport; never overwrite
    // an already-delivered state with "sent".
    if (message.state === "pending") {
      message.state = "sent";
      await this.persistPatch(message.id, { state: "sent", error: undefined });
      this.armAckTimer(message);
    }
    this.emitChange();
  }

  /**
   * Manual retry of a failed message: same id and sequence. Sent now if the
   * person is connected, otherwise queued for when they are.
   */
  async retry(messageId: string): Promise<MessageRecord | undefined> {
    const found = this.findMessage(messageId);
    if (!found || found.message.direction !== "out" || found.message.state !== "failed") return undefined;
    const { message, conversationId } = found;
    if (!this.conversations.has(conversationId)) return undefined;
    const online = this.isPeerOnline(conversationId);
    message.state = online ? "pending" : "queued";
    message.error = undefined;
    message.ts = this.now();
    const generation = this.globalGeneration + this.generation(conversationId);
    this.persisting.add(message.id);
    this.emitChange();
    try {
      if (this.identity) message.proof = await this.identity.signMessage("msg", this.room, message);
      await this.storage.patchMessage(message.id, { state: "queued", error: undefined, ts: message.ts });
    } catch (error) {
      message.state = "failed";
      message.error = "storage";
      this.events.onStorageError?.("patchMessage", error);
      this.emitChange();
      return message;
    } finally {
      this.persisting.delete(message.id);
    }
    if (generation !== this.globalGeneration + this.generation(conversationId)) return message;
    if (message.state === "queued") this.flushQueue(conversationId);
    else if (message.state === "pending") this.sendFrame(conversationId, message);
    return message;
  }

  private findMessage(messageId: string): { message: MessageRecord; conversationId: string } | undefined {
    for (const [conversationId, list] of this.messages) {
      const message = list.find((m) => m.id === messageId);
      if (message) return { message, conversationId };
    }
    return undefined;
  }

  private upsertMessage(message: MessageRecord): void {
    const list = this.messages.get(message.conversationId) ?? [];
    const index = list.findIndex((m) => m.id === message.id);
    if (index >= 0) list[index] = message;
    else list.push(message);
    list.sort(byMessageOrder);
    this.messages.set(message.conversationId, list);
  }

  private async persistPatch(id: string, patch: Partial<MessageRecord>): Promise<void> {
    try {
      await this.storage.patchMessage(id, patch);
    } catch (error) {
      this.events.onStorageError?.("patchMessage", error);
    }
  }

  private armAckTimer(message: MessageRecord): void {
    this.clearAckTimer(message.id);
    const timer = setTimeout(() => {
      this.ackTimers.delete(message.id);
      if (message.state === "pending" || message.state === "sent") {
        const peerId = this.peerIdForConversation(message.conversationId);
        if (peerId !== undefined && this.transport.isAway?.(peerId)) {
          // Not a failure: it waits, and goes out when they are back.
          message.state = "queued";
          message.error = undefined;
          void this.persistPatch(message.id, { state: "queued", error: undefined });
          this.emitChange();
          return;
        }
        message.state = "failed";
        message.error = "no acknowledgment";
        void this.persistPatch(message.id, { state: "failed", error: "no acknowledgment" });
        this.emitChange();
      }
    }, this.ackTimeoutMs);
    this.ackTimers.set(message.id, timer);
  }

  private clearAckTimer(id: string): void {
    const timer = this.ackTimers.get(id);
    if (timer) clearTimeout(timer);
    this.ackTimers.delete(id);
  }

  /** Called when the DataChannel opens: announce persistent identity. */
  announce(peerId: string): void {
    const hello: HelloFrame = {
      v: 1,
      kind: "hello",
      room: this.room,
      sender: this.profile.id,
      id: randomId(),
      ts: this.now(),
      conversationId: "",
      nick: this.profile.nick,
      avatar: this.profile.avatar,
    };
    this.transport.send(peerId, encodeFrame(hello));
  }

  /** Route one untrusted text frame from a specific peer connection. */
  receive(peerId: string, data: string): void {
    const frame = decodeFrame(data);
    if (!frame) {
      this.events.onNotice?.("dropped malformed payload frame");
      return;
    }
    if (frame.room !== this.room) {
      this.events.onNotice?.("dropped frame from another room");
      return;
    }
    if (frame.kind === "hello") {
      if (this.identity && frame.sender !== peerId) return;
      this.handleHello(peerId, frame);
      return;
    }
    // Every DataChannel frame fans out to all managers; file, group and
    // status frames belong to their own managers and are not anomalies here.
    if (frame.kind !== "msg" && frame.kind !== "ack" && frame.kind !== "typing") return;
    const peer = this.peers.get(peerId);
    if (!peer) {
      this.events.onNotice?.("dropped payload before identity handshake");
      return;
    }
    if (frame.sender !== peer.profileId) {
      this.events.onNotice?.("dropped spoofed sender frame");
      return;
    }
    if (frame.conversationId !== conversationIdFor(this.profile.id, peer.profileId)) {
      this.events.onNotice?.("dropped frame for another conversation");
      return;
    }
    switch (frame.kind) {
      case "msg": {
        const whole = this.pieces.add(peer.profileId, frame);
        if (whole) void this.handleMessage(peer, whole);
        break;
      }
      case "ack":
        void this.handleAck(peer, frame);
        break;
      case "typing":
        this.handleTyping(frame.conversationId, frame.typing);
        break;
      default:
        break; // file frames belong to FileTransferManager
    }
  }

  private handleHello(peerId: string, frame: HelloFrame): void {
    if (frame.sender === this.profile.id) {
      // Same browser profile in another tab: one active session per profile.
      this.events.onNotice?.("another tab is using this browser profile");
      return;
    }
    const existingPeer = this.profileToPeer.get(frame.sender);
    if (existingPeer && existingPeer !== peerId && this.transport.isOpen(existingPeer)) {
      this.events.onNotice?.(`duplicate profile identity rejected: ${frame.nick}`);
      return;
    }
    // Our own hello goes out the moment our channel opens. If the other side's channel is not yet
    // open at that moment, it arrives and is thrown away, and that side then drops everything we
    // send (it does not know who we are). A hello from them proves their channel is open, so we
    // answer the first one on each link: one of our hellos then always gets through.
    if (!this.greeted.has(peerId)) {
      this.greeted.add(peerId);
      this.announce(peerId);
    }
    const previous = this.peers.get(peerId);
    if (previous && previous.profileId !== frame.sender) {
      this.profileToPeer.delete(previous.profileId);
    }
    const unchanged =
      previous?.profileId === frame.sender && previous.nick === frame.nick && previous.avatar === frame.avatar;
    const peer: RemotePeer = {
      peerId,
      profileId: frame.sender,
      nick: frame.nick,
      avatar: frame.avatar,
    };
    this.peers.set(peerId, peer);
    this.profileToPeer.set(peer.profileId, peerId);
    // The same hello again (the answer to ours, or a repeat): nothing has changed, nothing to redo.
    if (unchanged) return;
    // Keep existing conversation metadata fresh after a rename/reconnect.
    const conversationId = conversationIdFor(this.profile.id, peer.profileId);
    const conversation = this.conversations.get(conversationId);
    if (conversation) {
      const updated = { ...conversation, nick: peer.nick, avatar: peer.avatar, room: this.room };
      this.conversations.set(conversationId, updated);
      void this.storage.patchConversation(conversationId, {
        nick: peer.nick,
        avatar: peer.avatar,
        room: this.room,
      });
    }
    this.events.onPeerReady?.(peer);
    // They are back: whatever waited for them goes out now, oldest first.
    this.flushQueue(conversationId);
    this.emitChange();
  }

  private async handleMessage(peer: RemotePeer, frame: MessageFrame): Promise<void> {
    if (this.identity) {
      if (!await this.identity.accepts(frame).catch(() => false)) {
        this.events.onNotice?.("Blocked a message with an unknown or invalid signature.");
        return;
      }
      if (this.disposed || this.peers.get(peer.peerId)?.profileId !== peer.profileId) return;
    }
    const conversationId = frame.conversationId;
    const list = this.messages.get(conversationId) ?? [];
    const duplicate = list.find((m) => m.id === frame.id);
    if (duplicate) {
      // Idempotent: re-ack so a lost ack can complete the sender's retry.
      // A disappeared message stays gone: its tombstone keeps the id.
      this.sendAck(peer.peerId, conversationId, frame.id);
      return;
    }
    if (frame.timer !== undefined) {
      await this.handleTimer(peer, frame);
      return;
    }
    const now = this.now();
    const existing = this.conversations.get(conversationId);
    const active = this.active === conversationId;
    const silent = isSilent(frame);
    const conversation: Conversation = existing && silent
      ? { ...existing, nick: peer.nick, avatar: peer.avatar, room: this.room }
      : existing
      ? {
          ...existing,
          nick: peer.nick,
          avatar: peer.avatar,
          room: this.room,
          updatedAt: now,
          lastMessageAt: now,
          lastPreview: invitePreview(frame.app) ?? preview(frame.text, frame.sticker),
          unread: active ? 0 : existing.unread + 1,
        }
      : {
          id: conversationId,
          peerId: peer.profileId,
          nick: peer.nick,
          avatar: peer.avatar,
          room: this.room,
          createdAt: now,
          updatedAt: now,
          lastMessageAt: now,
          lastPreview: silent ? "" : invitePreview(frame.app) ?? preview(frame.text, frame.sticker),
          unread: active || silent ? 0 : 1,
          draft: "",
        };
    const message: MessageRecord = {
      id: frame.id,
      conversationId,
      direction: "in",
      senderId: peer.profileId,
      seq: frame.seq,
      ts: now,
      text: frame.app?.t === "react" ? reactionText(frame.app.e) : frame.text,
      state: "delivered",
      ackedAt: now,
      ...(frame.proof ? { proof: frame.proof } : {}),
      ...(frame.sticker ? { sticker: frame.sticker } : {}),
      ...(frame.link ? { link: frame.link } : {}),
      ...(frame.rich ? { rich: frame.rich } : {}),
      // The countdown starts now, at delivery.
      ...(frame.ttl ? { ttl: frame.ttl, expiresAt: now + frame.ttl } : {}),
      ...(frame.app ? { app: frame.app } : {}),
    };
    const notice = silent ? stepNotice(list, message, this.profile.id) : null;
    if (notice) {
      Object.assign(conversation, { updatedAt: now, lastMessageAt: now, lastPreview: notice, unread: active ? 0 : Math.max(conversation.unread, 1) });
    }
    try {
      // Durable write first; acknowledgment only after it succeeds.
      await this.storage.saveIncoming(message, conversation);
    } catch (error) {
      this.events.onStorageError?.("saveIncoming", error);
      this.events.onNotice?.("could not store incoming message; sender will see it as failed");
      return;
    }
    this.conversations.set(conversationId, conversation);
    this.upsertMessage(message);
    this.sendAck(peer.peerId, conversationId, frame.id);
    this.scheduleSweep(message.expiresAt);
    this.events.onMessage?.(message, conversation);
    this.emitChange();
  }

  /**
   * A timer notice from the other person. Applied when its version is
   * newer (ties: larger profile id), so both sides end on the same setting.
   * One that loses is acknowledged but not shown.
   */
  private async handleTimer(peer: RemotePeer, frame: MessageFrame): Promise<void> {
    const conversationId = frame.conversationId;
    const timer = frame.timer ?? 0;
    const version = frame.timerVersion ?? 0;
    const existing = this.conversations.get(conversationId);
    const currentVersion = existing?.timerVersion ?? 0;
    const wins = version > currentVersion || (version === currentVersion && frame.sender > (existing?.timerBy ?? ""));
    if (!wins) {
      this.sendAck(peer.peerId, conversationId, frame.id);
      return;
    }
    const now = this.now();
    const settings = { disappearAfter: timer, timerVersion: version, timerBy: frame.sender };
    const conversation: Conversation = existing
      ? {
          ...existing,
          ...settings,
          nick: peer.nick,
          avatar: peer.avatar,
          room: this.room,
          updatedAt: now,
          lastMessageAt: now,
          lastPreview: timerNoticeText(timer),
        }
      : {
          id: conversationId,
          peerId: peer.profileId,
          nick: peer.nick,
          avatar: peer.avatar,
          room: this.room,
          createdAt: now,
          updatedAt: now,
          lastMessageAt: now,
          lastPreview: timerNoticeText(timer),
          unread: 0,
          draft: "",
          ...settings,
        };
    const message: MessageRecord = {
      id: frame.id,
      conversationId,
      direction: "in",
      senderId: peer.profileId,
      seq: frame.seq,
      ts: now,
      text: "",
      state: "delivered",
      ackedAt: now,
      timer,
      timerVersion: version,
      ...(frame.proof ? { proof: frame.proof } : {}),
    };
    try {
      await this.storage.saveIncoming(message, conversation);
    } catch (error) {
      this.events.onStorageError?.("saveIncoming", error);
      return;
    }
    this.conversations.set(conversationId, conversation);
    this.upsertMessage(message);
    this.sendAck(peer.peerId, conversationId, frame.id);
    this.emitChange();
  }

  private sendAck(peerId: string, conversationId: string, ackId: string): void {
    const ack: AckFrame = {
      v: 1,
      kind: "ack",
      room: this.room,
      conversationId,
      sender: this.profile.id,
      id: randomId(),
      ts: this.now(),
      ackId,
    };
    this.transport.send(peerId, encodeFrame(ack));
  }

  private async handleAck(peer: RemotePeer, frame: AckFrame): Promise<void> {
    const found = this.findMessage(frame.ackId);
    if (!found || found.conversationId !== frame.conversationId) return;
    if (found.message.direction !== "out" || found.message.state === "delivered") return;
    found.message.state = "delivered";
    found.message.error = undefined;
    found.message.ackedAt = this.now();
    // A disappearing message starts its countdown at delivery.
    if (found.message.ttl) found.message.expiresAt = found.message.ackedAt + found.message.ttl;
    this.clearAckTimer(found.message.id);
    await this.persistPatch(found.message.id, {
      state: "delivered",
      error: undefined,
      ackedAt: found.message.ackedAt,
      ...(found.message.expiresAt !== undefined ? { expiresAt: found.message.expiresAt } : {}),
    });
    this.scheduleSweep(found.message.expiresAt);
    this.emitChange();
    void peer;
  }

  private handleTyping(conversationId: string, typing: boolean): void {
    const existing = this.typingTimers.get(conversationId);
    if (existing) clearTimeout(existing);
    this.typingTimers.delete(conversationId);
    if (typing) {
      const timer = setTimeout(() => {
        this.typingTimers.delete(conversationId);
        this.events.onTyping?.(conversationId, false);
        this.emitChange();
      }, this.typingTtlMs);
      this.typingTimers.set(conversationId, timer);
    }
    this.events.onTyping?.(conversationId, typing);
    this.emitChange();
  }

  /** Debounced ephemeral typing; never persisted. */
  notifyTyping(conversationId: string): void {
    const peerId = this.peerIdForConversation(conversationId);
    if (!peerId || !this.transport.isOpen(peerId)) return;
    const now = this.now();
    const last = this.typingSentAt.get(conversationId) ?? 0;
    if (now - last < this.typingThrottleMs) return;
    this.typingSentAt.set(conversationId, now);
    this.transport.send(
      peerId,
      encodeFrame({
        v: 1,
        kind: "typing",
        room: this.room,
        conversationId,
        sender: this.profile.id,
        id: randomId(),
        ts: now,
        typing: true,
      }),
    );
  }

  handlePeerClose(peerId: string): void {
    this.greeted.delete(peerId);
    const peer = this.peers.get(peerId);
    if (!peer) return;
    this.peers.delete(peerId);
    if (this.profileToPeer.get(peer.profileId) === peerId) this.profileToPeer.delete(peer.profileId);
    const conversationId = conversationIdFor(this.profile.id, peer.profileId);
    const list = this.messages.get(conversationId) ?? [];
    for (const message of list) {
      if (message.direction === "out" && (message.state === "pending" || message.state === "sent")) {
        // No ack yet: send it again (same id) when they are back.
        message.state = "queued";
        message.error = undefined;
        this.clearAckTimer(message.id);
        void this.persistPatch(message.id, { state: "queued", error: undefined });
      }
    }
    this.events.onPeerGone?.(peer);
    this.emitChange();
  }

  /** Clear local history; delayed acks cannot recreate deleted records. */
  async clearConversation(conversationId: string): Promise<void> {
    this.generations.set(conversationId, this.generation(conversationId) + 1);
    const list = this.messages.get(conversationId) ?? [];
    for (const message of list) this.clearAckTimer(message.id);
    const typing = this.typingTimers.get(conversationId);
    if (typing) clearTimeout(typing);
    this.typingTimers.delete(conversationId);
    await this.storage.clearConversation(conversationId);
    this.conversations.delete(conversationId);
    this.messages.delete(conversationId);
    if (this.active === conversationId) this.active = null;
    this.emitChange();
  }

  async clearAll(): Promise<void> {
    this.globalGeneration += 1;
    for (const id of this.ackTimers.keys()) this.clearAckTimer(id);
    for (const timer of this.typingTimers.values()) clearTimeout(timer);
    this.typingTimers.clear();
    await this.storage.clearAll();
    this.conversations.clear();
    this.messages.clear();
    this.active = null;
    this.emitChange();
  }

  dispose(): void {
    this.disposed = true;
    if (this.sweepTimer) clearTimeout(this.sweepTimer);
    this.sweepTimer = null;
    for (const id of this.ackTimers.keys()) this.clearAckTimer(id);
    for (const timer of this.typingTimers.values()) clearTimeout(timer);
    this.typingTimers.clear();
  }

  private emitChange(): void {
    this.events.onChange?.();
  }
}
