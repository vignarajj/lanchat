// Durable direct messaging (plan §9 Phase 2).
//
// Contract implemented here:
// - outgoing record is persisted BEFORE the frame is sent;
// - sent → delivered only on receiver ack, which the receiver sends only
//   after its own durable write;
// - ack timeout (10 s) marks failed; manual retry reuses the message id;
// - duplicate ids are idempotent and re-acknowledged;
// - no read receipts, no offline outbox, no automatic resend after reload.

import type { Profile } from "./profile.ts";
import { randomId } from "./profile.ts";
import type { ChatStorage, Conversation, MessageRecord } from "./storage.ts";
import { byMessageOrder } from "./idb-storage.ts";
import {
  conversationIdFor,
  decodeFrame,
  encodeFrame,
  validText,
  type AckFrame,
  type HelloFrame,
  type MessageFrame,
} from "./wire.ts";

export interface MessageTransport {
  isOpen(peerId: string): boolean;
  send(peerId: string, data: string): boolean;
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
}

export interface MessengerOptions {
  storage: ChatStorage;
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

function preview(text: string): string {
  return text.length > PREVIEW_MAX ? `${text.slice(0, PREVIEW_MAX - 1)}…` : text;
}

export class Messenger {
  readonly storage: ChatStorage;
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
  private ackTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private typingSentAt = new Map<string, number>();
  private generations = new Map<string, number>();
  private globalGeneration = 0;
  private active: string | null = null;

  constructor(options: MessengerOptions) {
    this.storage = options.storage;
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
      // No offline outbox: anything unacknowledged at reload is shown as
      // failed, never silently pending or delivered.
      for (const message of messages) {
        if (message.direction === "out" && (message.state === "pending" || message.state === "sent")) {
          message.state = "failed";
          message.error = "interrupted";
          await this.storage.patchMessage(message.id, { state: "failed", error: "interrupted" });
        }
      }
      this.messages.set(conversation.id, messages);
    }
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

  getMessages(conversationId: string): MessageRecord[] {
    return [...(this.messages.get(conversationId) ?? [])].sort(byMessageOrder);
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

  async sendText(conversationId: string, text: string): Promise<MessageRecord> {
    const conversation = this.conversations.get(conversationId);
    if (!conversation) throw new Error("unknown conversation");
    if (text.trim().length === 0) throw new Error("message is empty");
    if (!validText(text)) throw new Error("message exceeds 8 KiB");
    const peerId = this.profileToPeer.get(conversation.peerId);
    if (!peerId || !this.transport.isOpen(peerId)) throw new Error("peer is offline");

    const now = this.now();
    const message: MessageRecord = {
      id: randomId(),
      conversationId,
      direction: "out",
      senderId: this.profile.id,
      seq: this.nextSeq(conversationId),
      ts: now,
      text,
      state: "pending",
    };
    const updatedConversation: Conversation = {
      ...conversation,
      updatedAt: now,
      lastMessageAt: now,
      lastPreview: preview(text),
    };
    this.upsertMessage(message);
    this.conversations.set(conversationId, updatedConversation);
    const generation = this.globalGeneration + this.generation(conversationId);
    this.emitChange();

    try {
      await this.storage.saveOutgoing(message, updatedConversation);
    } catch (error) {
      message.state = "failed";
      message.error = "storage";
      this.events.onStorageError?.("saveOutgoing", error);
      this.emitChange();
      return message;
    }
    if (generation !== this.globalGeneration + this.generation(conversationId)) return message;

    const frame: MessageFrame = {
      v: 1,
      kind: "msg",
      room: this.room,
      conversationId,
      sender: this.profile.id,
      id: message.id,
      ts: message.ts,
      seq: message.seq,
      text,
    };
    const sent = this.transport.send(peerId, encodeFrame(frame));
    await this.markSent(message, sent ? undefined : "disconnected");
    return message;
  }

  private async markSent(message: MessageRecord, failure?: string): Promise<void> {
    if (failure) {
      message.state = "failed";
      message.error = failure;
      await this.persistPatch(message.id, { state: "failed", error: failure });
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

  /** Manual retry: same id and sequence, from zero assumptions. */
  async retry(messageId: string): Promise<MessageRecord | undefined> {
    const found = this.findMessage(messageId);
    if (!found || found.message.direction !== "out" || found.message.state !== "failed") return undefined;
    const { message, conversationId } = found;
    const conversation = this.conversations.get(conversationId);
    const peerId = conversation ? this.profileToPeer.get(conversation.peerId) : undefined;
    if (!conversation || !peerId || !this.transport.isOpen(peerId)) {
      message.error = "disconnected";
      this.emitChange();
      return message;
    }
    message.state = "pending";
    message.error = undefined;
    message.ts = this.now();
    const generation = this.globalGeneration + this.generation(conversationId);
    this.emitChange();
    try {
      await this.storage.patchMessage(message.id, { state: "pending", error: undefined, ts: message.ts });
    } catch (error) {
      message.state = "failed";
      message.error = "storage";
      this.events.onStorageError?.("patchMessage", error);
      this.emitChange();
      return message;
    }
    if (generation !== this.globalGeneration + this.generation(conversationId)) return message;
    const frame: MessageFrame = {
      v: 1,
      kind: "msg",
      room: this.room,
      conversationId,
      sender: this.profile.id,
      id: message.id,
      ts: message.ts,
      seq: message.seq,
      text: message.text,
    };
    const sent = this.transport.send(peerId, encodeFrame(frame));
    await this.markSent(message, sent ? undefined : "disconnected");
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
      case "msg":
        void this.handleMessage(peer, frame);
        break;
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
    const previous = this.peers.get(peerId);
    if (previous && previous.profileId !== frame.sender) {
      this.profileToPeer.delete(previous.profileId);
    }
    const peer: RemotePeer = {
      peerId,
      profileId: frame.sender,
      nick: frame.nick,
      avatar: frame.avatar,
    };
    this.peers.set(peerId, peer);
    this.profileToPeer.set(peer.profileId, peerId);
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
    this.emitChange();
  }

  private async handleMessage(peer: RemotePeer, frame: MessageFrame): Promise<void> {
    const conversationId = frame.conversationId;
    const list = this.messages.get(conversationId) ?? [];
    const duplicate = list.find((m) => m.id === frame.id);
    if (duplicate) {
      // Idempotent: re-ack so a lost ack can complete the sender's retry.
      this.sendAck(peer.peerId, conversationId, frame.id);
      return;
    }
    const now = this.now();
    const existing = this.conversations.get(conversationId);
    const active = this.active === conversationId;
    const conversation: Conversation = existing
      ? {
          ...existing,
          nick: peer.nick,
          avatar: peer.avatar,
          room: this.room,
          updatedAt: now,
          lastMessageAt: now,
          lastPreview: preview(frame.text),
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
          lastPreview: preview(frame.text),
          unread: active ? 0 : 1,
          draft: "",
        };
    const message: MessageRecord = {
      id: frame.id,
      conversationId,
      direction: "in",
      senderId: peer.profileId,
      seq: frame.seq,
      ts: now,
      text: frame.text,
      state: "delivered",
      ackedAt: now,
    };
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
    this.events.onMessage?.(message, conversation);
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
    this.clearAckTimer(found.message.id);
    await this.persistPatch(found.message.id, {
      state: "delivered",
      error: undefined,
      ackedAt: found.message.ackedAt,
    });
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
    const peer = this.peers.get(peerId);
    if (!peer) return;
    this.peers.delete(peerId);
    if (this.profileToPeer.get(peer.profileId) === peerId) this.profileToPeer.delete(peer.profileId);
    const conversationId = conversationIdFor(this.profile.id, peer.profileId);
    const list = this.messages.get(conversationId) ?? [];
    for (const message of list) {
      if (message.direction === "out" && (message.state === "pending" || message.state === "sent")) {
        message.state = "failed";
        message.error = "disconnected";
        this.clearAckTimer(message.id);
        void this.persistPatch(message.id, { state: "failed", error: "disconnected" });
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
    for (const id of this.ackTimers.keys()) this.clearAckTimer(id);
    for (const timer of this.typingTimers.values()) clearTimeout(timer);
    this.typingTimers.clear();
  }

  private emitChange(): void {
    this.events.onChange?.();
  }
}