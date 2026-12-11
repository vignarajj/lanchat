// Small creator-hosted groups (plan §9 Phase 4).
//
// The creator is the relay host: member payloads travel author → host →
// members over the existing pairwise DataChannels. The signaling server is
// never involved. Membership is an immutable 3–5 peer snapshot; there is no
// host migration, no post-creation membership editing and no history
// backfill. Host loss marks the group unavailable.

import type { Profile } from "./profile.ts";
import { randomId } from "./profile.ts";
import type {
  ChatStorage,
  GroupMember,
  GroupRecord,
  GroupState,
  MessageRecord,
} from "./storage.ts";
import { byMessageOrder } from "./idb-storage.ts";
import {
  decodeFrame,
  encodeFrame,
  parseLinkCard,
  parseSticker,
  validRich, validText,
  type Frame,
  type LinkCard,
  type Sticker,
  type GroupAckFrame,
  type GroupInviteFrame,
  type GroupMessageFrame,
  type GroupSystemFrame,
  type GroupTypingFrame,
  type GroupFrame,
} from "./wire.ts";

export interface GroupTransport {
  isOpen(peerId: string): boolean;
  send(peerId: string, data: string | ArrayBuffer): boolean;
  peerIdForProfile(profileId: string): string | undefined;
  peerProfileId(peerId: string): string | undefined;
  peerInfo(profileId: string): { nick: string; avatar: string } | undefined;
}

export interface GroupEvents {
  onChange?: () => void;
  onMessage?: (message: MessageRecord, group: GroupRecord) => void;
  onTyping?: (groupId: string, profileId: string, typing: boolean) => void;
  onStorageError?: (operation: string, error: unknown) => void;
  onNotice?: (text: string) => void;
}

export interface GroupManagerOptions {
  storage: ChatStorage;
  profile: Profile;
  room: string;
  transport: GroupTransport;
  events?: GroupEvents;
  now?: () => number;
  ackTimeoutMs?: number;
  typingThrottleMs?: number;
  typingTtlMs?: number;
  /** This load is the same tab coming back after a refresh: groups it hosts in this room carry on. */
  resumeHosted?: boolean;
}

const GROUP_NAME_MAX = 48;
const PREVIEW_MAX = 120;

function preview(text: string, sticker?: Sticker): string {
  if (sticker) return "Sticker";
  return text.length > PREVIEW_MAX ? `${text.slice(0, PREVIEW_MAX - 1)}…` : text;
}

export function groupId(): string {
  return `grp:${randomId()}`;
}

export function isGroupId(id: string): boolean {
  return id.startsWith("grp:");
}

export class GroupManager {
  private readonly storage: ChatStorage;
  profile: Profile;
  room: string;
  private readonly transport: GroupTransport;
  private readonly events: GroupEvents;
  private readonly now: () => number;
  private readonly ackTimeoutMs: number;
  private readonly typingThrottleMs: number;
  private readonly typingTtlMs: number;
  private readonly resumeHosted: boolean;

  private groups = new Map<string, GroupRecord>();
  private messages = new Map<string, MessageRecord[]>();
  private active: string | null = null;
  private ackTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private typingTimers = new Map<string, Map<string, ReturnType<typeof setTimeout>>>();
  private typingSentAt = new Map<string, number>();
  private offlineNotified = new Set<string>();

  constructor(options: GroupManagerOptions) {
    this.storage = options.storage;
    this.profile = options.profile;
    this.room = options.room;
    this.resumeHosted = options.resumeHosted === true;
    this.transport = options.transport;
    this.events = options.events ?? {};
    this.now = options.now ?? (() => Date.now());
    this.ackTimeoutMs = options.ackTimeoutMs ?? 10_000;
    this.typingThrottleMs = options.typingThrottleMs ?? 1_500;
    this.typingTtlMs = options.typingTtlMs ?? 4_000;
  }

  async init(): Promise<void> {
    const groups = await this.storage.listGroups();
    for (const stored of groups) {
      const group = { ...stored, members: stored.members.map((m) => ({ ...m })) };
      if (group.hostId === this.profile.id) {
        // The relay host is the browser session that created the group; there
        // is no host migration. A refresh that rejoins the room is the same
        // session. Any other load is a new one, and the group is over.
        const carriesOn = this.resumeHosted && group.room === this.room;
        if (!carriesOn && group.state !== "ended") group.state = "ended";
      } else if (group.state !== "ended") {
        // Nonhost: unavailable until the host's channel is observed again.
        group.state = "unavailable";
      }
      await this.storage.putGroup(group);
      this.groups.set(group.id, group);
      this.messages.set(group.id, await this.storage.listMessages(group.id));
    }
    this.emitChange();
  }

  listGroups(): GroupRecord[] {
    return [...this.groups.values()].sort(
      (a, b) => b.lastMessageAt - a.lastMessageAt || b.createdAt - a.createdAt,
    );
  }

  getGroup(id: string): GroupRecord | undefined {
    return this.groups.get(id);
  }

  getMessages(groupId: string): MessageRecord[] {
    return [...(this.messages.get(groupId) ?? [])].sort(byMessageOrder);
  }

  isHost(groupId: string): boolean {
    return this.groups.get(groupId)?.hostId === this.profile.id;
  }

  private isMember(group: GroupRecord, profileId: string): boolean {
    return group.members.some((m) => m.profileId === profileId);
  }

  private otherMembers(group: GroupRecord): GroupMember[] {
    return group.members.filter((m) => m.profileId !== this.profile.id);
  }

  private async saveGroup(group: GroupRecord): Promise<void> {
    try {
      await this.storage.putGroup(group);
    } catch (error) {
      this.events.onStorageError?.("putGroup", error);
    }
  }

  private async saveMessage(message: MessageRecord, group: GroupRecord): Promise<boolean> {
    try {
      await this.storage.saveGroupMessage(message, group);
      return true;
    } catch (error) {
      this.events.onStorageError?.("saveGroupMessage", error);
      return false;
    }
  }

  private upsertMessage(message: MessageRecord): void {
    const list = this.messages.get(message.conversationId) ?? [];
    const index = list.findIndex((m) => m.id === message.id);
    if (index >= 0) list[index] = message;
    else list.push(message);
    list.sort(byMessageOrder);
    this.messages.set(message.conversationId, list);
  }

  private sendToProfile(profileId: string, frame: Frame): boolean {
    const peerId = this.transport.peerIdForProfile(profileId);
    if (!peerId || !this.transport.isOpen(peerId)) return false;
    return this.transport.send(peerId, encodeFrame(frame));
  }

  private broadcast(group: GroupRecord, frame: Frame, exceptProfileId?: string): void {
    for (const member of group.members) {
      if (member.profileId === this.profile.id || member.profileId === exceptProfileId) continue;
      this.sendToProfile(member.profileId, frame);
    }
  }

  async createGroup(name: string, memberProfileIds: string[]): Promise<GroupRecord> {
    const unique = [...new Set(memberProfileIds)].filter((id) => id !== this.profile.id);
    if (unique.length < 2 || unique.length > 4) {
      throw new Error("choose 2–4 other online room peers");
    }
    const members: GroupMember[] = [
      { profileId: this.profile.id, nick: this.profile.nick, avatar: this.profile.avatar },
    ];
    for (const profileId of unique) {
      if (!this.transport.peerIdForProfile(profileId) || !this.transport.isOpen(this.transport.peerIdForProfile(profileId)!)) {
        throw new Error("all group members must be online");
      }
      const info = this.transport.peerInfo(profileId);
      if (!info) throw new Error("peer identity is still connecting");
      members.push({ profileId, nick: info.nick, avatar: info.avatar });
    }
    const trimmed = name.trim().slice(0, GROUP_NAME_MAX) || "Group";
    const now = this.now();
    const group: GroupRecord = {
      id: groupId(),
      room: this.room,
      name: trimmed,
      hostId: this.profile.id,
      members,
      createdAt: now,
      relaySeq: 0,
      state: "active",
      lastMessageAt: now,
      lastPreview: "",
      unread: 0,
      draft: "",
    };
    this.groups.set(group.id, group);
    this.messages.set(group.id, []);
    await this.saveGroup(group);
    const system = this.systemMessage(group, "created", this.profile.id, `${this.profile.nick} created the group`, 0);
    this.upsertMessage(system);
    await this.saveMessage(system, group);
    const invite: GroupInviteFrame = {
      v: 1,
      kind: "group-invite",
      room: this.room,
      conversationId: group.id,
      sender: this.profile.id,
      via: this.profile.id,
      id: `invite-${group.id}`,
      ts: now,
      name: group.name,
      hostId: group.hostId,
      members: group.members,
      createdAt: group.createdAt,
    };
    this.broadcast(group, invite);
    this.emitChange();
    return group;
  }

  private systemMessage(
    group: GroupRecord,
    event: GroupSystemFrame["event"],
    subjectId: string,
    text: string,
    relaySeq: number,
  ): MessageRecord {
    return {
      id:
        event === "created"
          ? `gsys-created-${group.id}`
          : event === "group-ended"
            ? `gsys-ended-${group.id}`
            : `gsys-${event}-${group.id}-${subjectId}-${relaySeq}`,
      conversationId: group.id,
      direction: "in",
      senderId: group.hostId,
      authorId: group.hostId,
      seq: relaySeq,
      relaySeq,
      ts: this.now(),
      text,
      state: "delivered",
      system: true,
      ackedAt: this.now(),
    };
  }

  private async emitSystem(
    group: GroupRecord,
    event: GroupSystemFrame["event"],
    subjectId: string,
    text: string,
  ): Promise<void> {
    group.relaySeq += 1;
    const message = this.systemMessage(group, event, subjectId, text, group.relaySeq);
    group.lastMessageAt = message.ts;
    group.lastPreview = text;
    this.upsertMessage(message);
    await this.saveMessage(message, group);
    const frame: GroupSystemFrame = {
      v: 1,
      kind: "group-system",
      room: this.room,
      conversationId: group.id,
      sender: this.profile.id,
      via: this.profile.id,
      id: message.id,
      ts: message.ts,
      relaySeq: group.relaySeq,
      event,
      subjectId,
      text,
    };
    this.broadcast(group, frame);
    this.emitChange();
  }

  private nextAuthorSeq(groupId: string): number {
    let max = -1;
    for (const message of this.messages.get(groupId) ?? []) {
      if (message.authorId === this.profile.id && !message.system) max = Math.max(max, message.seq);
    }
    return max + 1;
  }

  private receiptsFor(group: GroupRecord): Record<string, "pending" | "delivered"> {
    const receipts: Record<string, "pending" | "delivered"> = {};
    for (const member of group.members) {
      if (member.profileId !== this.profile.id) receipts[member.profileId] = "pending";
    }
    return receipts;
  }

  /** Send a sticker to the group: a message with empty text. */
  sendSticker(groupId: string, sticker: Sticker): Promise<MessageRecord> {
    return this.sendText(groupId, "", { sticker });
  }

  /**
   * Send text, or a sticker (`options.sticker`, text ignored). A link card
   * (`options.link`) rides along with text that contains its link.
   */
  async sendText(
    groupId: string,
    text: string,
    options: { sticker?: Sticker; link?: LinkCard; rich?: string } = {},
  ): Promise<MessageRecord> {
    let { sticker, link, rich } = options;
    const group = this.groups.get(groupId);
    if (!group) throw new Error("unknown group");
    if (group.state !== "active") throw new Error("group is unavailable");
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
    if (!validText(text)) throw new Error("message exceeds 8 KiB");
    if (rich !== undefined && !validRich(rich)) throw new Error("message formatting is too large");
    const host = group.hostId === this.profile.id;
    if (!host && !this.transport.peerIdForProfile(group.hostId)) throw new Error("host is offline");
    const now = this.now();
    const message: MessageRecord = {
      id: randomId(),
      conversationId: groupId,
      direction: "out",
      senderId: this.profile.id,
      authorId: this.profile.id,
      seq: this.nextAuthorSeq(groupId),
      ts: now,
      text,
      state: "pending",
      receipts: this.receiptsFor(group),
      ...(sticker ? { sticker } : {}),
      ...(link ? { link } : {}),
      ...(rich ? { rich } : {}),
    };
    group.lastMessageAt = now;
    group.lastPreview = preview(text, sticker);
    this.upsertMessage(message);
    this.emitChange();

    if (host) {
      group.relaySeq += 1;
      message.relaySeq = group.relaySeq;
      message.state = "sent";
      await this.saveMessage(message, group);
      this.broadcast(group, {
        v: 1,
        kind: "group-msg",
        room: this.room,
        conversationId: groupId,
        sender: this.profile.id,
        via: this.profile.id,
        id: message.id,
        ts: message.ts,
        seq: message.seq,
        relaySeq: message.relaySeq,
        text,
        ...(sticker ? { sticker } : {}),
        ...(link ? { link } : {}),
        ...(rich ? { rich } : {}),
      });
      this.emitChange();
      return message;
    }

    const sent = this.sendToProfile(group.hostId, {
      v: 1,
      kind: "group-msg",
      room: this.room,
      conversationId: groupId,
      sender: this.profile.id,
      via: this.profile.id,
      id: message.id,
      ts: message.ts,
      seq: message.seq,
      relaySeq: 0,
      text,
      ...(sticker ? { sticker } : {}),
      ...(link ? { link } : {}),
      ...(rich ? { rich } : {}),
    });
    if (!sent) {
      message.state = "failed";
      message.error = "host offline";
      await this.storage.patchMessage(message.id, { state: "failed", error: "host offline" });
      this.emitChange();
      return message;
    }
    await this.saveMessage(message, group);
    this.armAckTimer(message);
    this.emitChange();
    return message;
  }

  private armAckTimer(message: MessageRecord): void {
    this.clearAckTimer(message.id);
    this.ackTimers.set(
      message.id,
      setTimeout(() => {
        this.ackTimers.delete(message.id);
        if (message.state === "pending" || message.state === "sent") {
          message.state = "failed";
          message.error = "no acknowledgment";
          void this.storage.patchMessage(message.id, { state: "failed", error: "no acknowledgment" });
          this.emitChange();
        }
      }, this.ackTimeoutMs),
    );
  }

  private clearAckTimer(id: string): void {
    const timer = this.ackTimers.get(id);
    if (timer) clearTimeout(timer);
    this.ackTimers.delete(id);
  }

  async retry(messageId: string): Promise<MessageRecord | undefined> {
    for (const [groupId, list] of this.messages) {
      const message = list.find((m) => m.id === messageId);
      if (!message || message.direction !== "out" || message.state !== "failed") continue;
      const group = this.groups.get(groupId);
      if (!group || group.state !== "active") return message;
      message.state = "pending";
      message.error = undefined;
      if (group.hostId === this.profile.id) {
        message.state = "sent";
        await this.storage.patchMessage(message.id, { state: "sent", error: undefined });
        this.broadcast(group, {
          v: 1,
          kind: "group-msg",
          room: this.room,
          conversationId: groupId,
          sender: this.profile.id,
          via: this.profile.id,
          id: message.id,
          ts: message.ts,
          seq: message.seq,
          relaySeq: message.relaySeq ?? 0,
          text: message.text,
          ...(message.sticker ? { sticker: message.sticker } : {}),
          ...(message.link ? { link: message.link } : {}),
          ...(message.rich ? { rich: message.rich } : {}),
        });
      } else {
        const sent = this.sendToProfile(group.hostId, {
          v: 1,
          kind: "group-msg",
          room: this.room,
          conversationId: groupId,
          sender: this.profile.id,
          via: this.profile.id,
          id: message.id,
          ts: message.ts,
          seq: message.seq,
          relaySeq: 0,
          text: message.text,
          ...(message.sticker ? { sticker: message.sticker } : {}),
          ...(message.link ? { link: message.link } : {}),
          ...(message.rich ? { rich: message.rich } : {}),
        });
        if (!sent) {
          message.state = "failed";
          message.error = "host offline";
        } else {
          await this.storage.patchMessage(message.id, { state: "pending", error: undefined });
          this.armAckTimer(message);
        }
      }
      this.emitChange();
      return message;
    }
    return undefined;
  }

  /** Route one untrusted group frame from a specific peer connection. */
  receive(peerId: string, data: string | ArrayBuffer): void {
    if (typeof data !== "string") return; // group file chunks handled by GroupFileManager
    const decoded = decodeFrame(data);
    if (!decoded || !decoded.kind.startsWith("group-")) return;
    const frame = decoded as GroupFrame;
    if (frame.room !== this.room) return;
    const peerProfileId = this.transport.peerProfileId(peerId);
    if (!peerProfileId || frame.via !== peerProfileId) {
      this.events.onNotice?.("dropped group frame with bad relay binding");
      return;
    }
    if (frame.kind === "group-invite") {
      this.handleInvite(frame);
      return;
    }
    const group = this.groups.get(frame.conversationId);
    if (!group) return;
    if (group.hostId === this.profile.id) {
      this.receiveAsHost(group, frame);
    } else {
      this.receiveAsMember(group, frame);
    }
  }

  private handleInvite(frame: GroupInviteFrame): void {
    if (frame.sender !== frame.hostId || frame.via !== frame.hostId) return;
    if (frame.hostId === this.profile.id) return;
    if (this.groups.has(frame.conversationId)) return;
    if (!frame.members.some((m) => m.profileId === this.profile.id)) return;
    if (!frame.members.some((m) => m.profileId === frame.hostId)) return;
    const now = this.now();
    const group: GroupRecord = {
      id: frame.conversationId,
      room: this.room,
      name: frame.name,
      hostId: frame.hostId,
      members: frame.members.map((m) => ({ ...m })),
      createdAt: frame.createdAt,
      relaySeq: 0,
      state: "active",
      lastMessageAt: now,
      lastPreview: `${frame.members.find((m) => m.profileId === frame.hostId)?.nick ?? "Host"} created the group`,
      unread: 1,
      draft: "",
    };
    const system = this.systemMessage(
      group,
      "created",
      frame.hostId,
      group.lastPreview,
      0,
    );
    this.groups.set(group.id, group);
    this.messages.set(group.id, [system]);
    void this.saveMessage(system, group);
    this.emitChange();
  }

  private receiveAsHost(group: GroupRecord, frame: GroupFrame): void {
    if (!this.isMember(group, frame.sender)) return;
    switch (frame.kind) {
      case "group-msg": {
        if (frame.via !== frame.sender) return;
        this.handleHostMessage(group, frame);
        break;
      }
      case "group-ack": {
        if (frame.via !== frame.sender || frame.recipientId !== frame.sender) return;
        this.handleHostAck(group, frame);
        break;
      }
      case "group-typing": {
        if (frame.via !== frame.sender) return;
        this.noteTyping(group.id, frame.sender, frame.typing);
        this.broadcast(group, { ...frame, via: this.profile.id }, frame.sender);
        break;
      }
      default:
        break;
    }
  }

  private handleHostMessage(group: GroupRecord, frame: GroupMessageFrame): void {
    const existing = (this.messages.get(group.id) ?? []).find((m) => m.id === frame.id);
    if (existing) {
      // Retry/duplicate: re-ack host receipt and re-send only to pending
      // recipients with the original relay sequence.
      this.sendHostAck(group, existing);
      this.forwardToPending(group, existing, frame.sender);
      return;
    }
    group.relaySeq += 1;
    const now = this.now();
    const message: MessageRecord = {
      id: frame.id,
      conversationId: group.id,
      direction: "in",
      senderId: frame.sender,
      authorId: frame.sender,
      seq: frame.seq,
      relaySeq: group.relaySeq,
      ts: now,
      text: frame.text,
      state: "delivered",
      ackedAt: now,
      ...(frame.sticker ? { sticker: frame.sticker } : {}),
      ...(frame.link ? { link: frame.link } : {}),
      ...(frame.rich ? { rich: frame.rich } : {}),
      receipts: this.receiptsFor(group),
    };
    if (message.receipts) delete message.receipts[frame.sender];
    group.lastMessageAt = now;
    group.lastPreview = preview(frame.text, frame.sticker);
    group.unread = this.active === group.id ? 0 : group.unread + 1;
    this.upsertMessage(message);
    void this.saveMessage(message, group).then((ok) => {
      if (!ok) return;
      this.sendHostAck(group, message);
      this.forwardToPending(group, message, frame.sender);
      this.events.onMessage?.(message, group);
      this.emitChange();
    });
  }

  private sendHostAck(group: GroupRecord, message: MessageRecord): void {
    const author = message.authorId ?? message.senderId;
    if (author === this.profile.id) return;
    this.sendToProfile(author, {
      v: 1,
      kind: "group-ack",
      room: this.room,
      conversationId: group.id,
      sender: this.profile.id,
      via: this.profile.id,
      id: randomId(),
      ts: this.now(),
      ackId: message.id,
      recipientId: this.profile.id,
      relaySeq: message.relaySeq ?? 0,
    });
  }

  private forwardToPending(group: GroupRecord, message: MessageRecord, authorId: string): void {
    const frame: GroupMessageFrame = {
      v: 1,
      kind: "group-msg",
      room: this.room,
      conversationId: group.id,
      sender: authorId,
      via: this.profile.id,
      id: message.id,
      ts: message.ts,
      seq: message.seq,
      relaySeq: message.relaySeq ?? 0,
      text: message.text,
      ...(message.sticker ? { sticker: message.sticker } : {}),
      ...(message.link ? { link: message.link } : {}),
      ...(message.rich ? { rich: message.rich } : {}),
    };
    for (const member of group.members) {
      if (member.profileId === this.profile.id || member.profileId === authorId) continue;
      if (message.receipts?.[member.profileId] === "delivered") continue;
      this.sendToProfile(member.profileId, frame);
    }
  }

  private handleHostAck(group: GroupRecord, frame: GroupAckFrame): void {
    const message = (this.messages.get(group.id) ?? []).find((m) => m.id === frame.ackId);
    if (!message) return;
    const author = message.authorId ?? message.senderId;
    if (message.receipts && message.receipts[frame.recipientId]) {
      message.receipts[frame.recipientId] = "delivered";
    }
    if (author === this.profile.id) {
      // Ack for a host-authored message.
      this.updateHostMessageState(message);
    } else {
      // Ack for another author's message: forward to the author.
      this.sendToProfile(author, { ...frame, via: this.profile.id });
    }
    void this.storage.patchMessage(message.id, { receipts: message.receipts, state: message.state });
    this.emitChange();
  }

  private updateHostMessageState(message: MessageRecord): void {
    const receipts = message.receipts ?? {};
    const values = Object.values(receipts);
    if (values.length > 0 && values.every((v) => v === "delivered")) {
      message.state = "delivered";
      message.ackedAt = this.now();
    }
  }

  private receiveAsMember(group: GroupRecord, frame: GroupFrame): void {
    if (frame.via !== group.hostId) return;
    switch (frame.kind) {
      case "group-msg": {
        if (!this.isMember(group, frame.sender)) return;
        this.handleMemberMessage(group, frame);
        break;
      }
      case "group-ack": {
        if (frame.recipientId === this.profile.id) return; // our own ack echoed
        if (!this.isMember(group, frame.recipientId)) return;
        this.handleAuthorAck(group, frame);
        break;
      }
      case "group-typing": {
        if (!this.isMember(group, frame.sender)) return;
        this.noteTyping(group.id, frame.sender, frame.typing);
        break;
      }
      case "group-system": {
        if (frame.sender !== group.hostId) return;
        this.handleSystem(group, frame);
        break;
      }
      default:
        break;
    }
  }

  private handleMemberMessage(group: GroupRecord, frame: GroupMessageFrame): void {
    const existing = (this.messages.get(group.id) ?? []).find((m) => m.id === frame.id);
    if (existing) {
      this.sendMemberAck(group, existing);
      return;
    }
    const now = this.now();
    const message: MessageRecord = {
      id: frame.id,
      conversationId: group.id,
      direction: "in",
      senderId: frame.sender,
      authorId: frame.sender,
      seq: frame.seq,
      relaySeq: frame.relaySeq,
      ts: now,
      text: frame.text,
      state: "delivered",
      ackedAt: now,
      ...(frame.sticker ? { sticker: frame.sticker } : {}),
      ...(frame.link ? { link: frame.link } : {}),
      ...(frame.rich ? { rich: frame.rich } : {}),
    };
    group.lastMessageAt = now;
    group.lastPreview = preview(frame.text, frame.sticker);
    group.unread = this.active === group.id ? 0 : group.unread + 1;
    this.upsertMessage(message);
    void this.saveMessage(message, group).then((ok) => {
      if (!ok) return;
      this.sendMemberAck(group, message);
      this.events.onMessage?.(message, group);
      this.emitChange();
    });
  }

  private sendMemberAck(group: GroupRecord, message: MessageRecord): void {
    this.sendToProfile(group.hostId, {
      v: 1,
      kind: "group-ack",
      room: this.room,
      conversationId: group.id,
      sender: this.profile.id,
      via: this.profile.id,
      id: randomId(),
      ts: this.now(),
      ackId: message.id,
      recipientId: this.profile.id,
      relaySeq: message.relaySeq ?? 0,
    });
  }

  private handleAuthorAck(group: GroupRecord, frame: GroupAckFrame): void {
    const message = (this.messages.get(group.id) ?? []).find((m) => m.id === frame.ackId);
    if (!message || message.authorId !== this.profile.id || message.direction !== "out") return;
    if (frame.relaySeq > 0) message.relaySeq = frame.relaySeq;
    if (message.receipts && message.receipts[frame.recipientId]) {
      message.receipts[frame.recipientId] = "delivered";
    }
    const values = Object.values(message.receipts ?? {});
    if (values.length > 0 && values.every((v) => v === "delivered")) {
      message.state = "delivered";
      message.ackedAt = this.now();
      this.clearAckTimer(message.id);
    } else if (message.state === "pending") {
      message.state = "sent";
    }
    void this.storage.patchMessage(message.id, {
      receipts: message.receipts,
      state: message.state,
      ackedAt: message.ackedAt,
    });
    this.emitChange();
  }

  private handleSystem(group: GroupRecord, frame: GroupSystemFrame): void {
    if ((this.messages.get(group.id) ?? []).some((m) => m.id === frame.id)) return;
    const message = this.systemMessage(group, frame.event, frame.subjectId, frame.text, frame.relaySeq);
    message.id = frame.id;
    message.ts = this.now();
    group.relaySeq = Math.max(group.relaySeq, frame.relaySeq);
    group.lastMessageAt = message.ts;
    group.lastPreview = frame.text;
    group.unread = this.active === group.id ? 0 : group.unread + 1;
    if (frame.event === "group-ended") group.state = "ended";
    this.upsertMessage(message);
    void this.saveMessage(message, group);
    this.emitChange();
  }

  private noteTyping(groupId: string, profileId: string, typing: boolean): void {
    let groupTyping = this.typingTimers.get(groupId);
    if (!groupTyping) {
      groupTyping = new Map();
      this.typingTimers.set(groupId, groupTyping);
    }
    const existing = groupTyping.get(profileId);
    if (existing) clearTimeout(existing);
    groupTyping.delete(profileId);
    if (typing) {
      groupTyping.set(
        profileId,
        setTimeout(() => {
          groupTyping?.delete(profileId);
          this.events.onTyping?.(groupId, profileId, false);
          this.emitChange();
        }, this.typingTtlMs),
      );
    }
    this.events.onTyping?.(groupId, profileId, typing);
    this.emitChange();
  }

  typingNames(groupId: string): string[] {
    const groupTyping = this.typingTimers.get(groupId);
    if (!groupTyping) return [];
    const group = this.groups.get(groupId);
    return [...groupTyping.keys()].map(
      (id) => group?.members.find((m) => m.profileId === id)?.nick ?? id,
    );
  }

  notifyTyping(groupId: string): void {
    const group = this.groups.get(groupId);
    if (!group || group.state !== "active") return;
    const now = this.now();
    if (now - (this.typingSentAt.get(groupId) ?? 0) < this.typingThrottleMs) return;
    this.typingSentAt.set(groupId, now);
    const frame: GroupTypingFrame = {
      v: 1,
      kind: "group-typing",
      room: this.room,
      conversationId: groupId,
      sender: this.profile.id,
      via: this.profile.id,
      id: randomId(),
      ts: now,
      typing: true,
    };
    if (group.hostId === this.profile.id) this.broadcast(group, frame);
    else this.sendToProfile(group.hostId, frame);
  }

  async setActive(groupId: string | null): Promise<void> {
    this.active = groupId;
    if (!groupId) return;
    const group = this.groups.get(groupId);
    if (group && group.unread > 0) {
      group.unread = 0;
      await this.storage.patchGroup(groupId, { unread: 0 });
      this.emitChange();
    }
  }

  async setDraft(groupId: string, draft: string): Promise<void> {
    const group = this.groups.get(groupId);
    if (!group) return;
    group.draft = draft;
    await this.storage.patchGroup(groupId, { draft });
  }

  /** Host observed a member's channel open again. */
  handlePeerOpen(profileId: string): void {
    for (const key of [...this.offlineNotified]) {
      if (key.endsWith(`:${profileId}`)) this.offlineNotified.delete(key);
    }
    for (const group of this.groups.values()) {
      if (group.hostId === this.profile.id) continue;
      if (group.hostId === profileId && group.state === "unavailable") {
        group.state = "active";
        void this.saveGroup(group);
        this.emitChange();
      }
    }
  }

  /** Host or member channel closed. */
  handlePeerClose(profileId: string): void {
    for (const group of this.groups.values()) {
      if (group.hostId === this.profile.id && group.state === "active") {
        if (!this.isMember(group, profileId)) continue;
        const key = `${group.id}:${profileId}`;
        if (this.offlineNotified.has(key)) continue;
        this.offlineNotified.add(key);
        const member = group.members.find((m) => m.profileId === profileId);
        void this.emitSystem(group, "member-left", profileId, `${member?.nick ?? "A member"} left`);
      } else if (group.hostId === profileId && group.state === "active") {
        group.state = "unavailable";
        void this.saveGroup(group);
        this.emitChange();
      }
    }
  }

  /** Host intentionally leaves: tell members before the channels close. */
  async endHostedGroups(reason = "host left"): Promise<void> {
    for (const group of this.groups.values()) {
      if (group.hostId !== this.profile.id || group.state !== "active") continue;
      await this.emitSystem(group, "group-ended", this.profile.id, `${this.profile.nick} ended the group (${reason})`);
      group.state = "ended";
      await this.saveGroup(group);
    }
    this.emitChange();
  }

  async clearGroup(groupId: string): Promise<void> {
    const list = this.messages.get(groupId) ?? [];
    for (const message of list) this.clearAckTimer(message.id);
    const typing = this.typingTimers.get(groupId);
    if (typing) {
      for (const timer of typing.values()) clearTimeout(timer);
      this.typingTimers.delete(groupId);
    }
    await this.storage.clearConversation(groupId);
    this.groups.delete(groupId);
    this.messages.delete(groupId);
    if (this.active === groupId) this.active = null;
    this.emitChange();
  }

  async clearAll(): Promise<void> {
    for (const id of this.ackTimers.keys()) this.clearAckTimer(id);
    for (const typing of this.typingTimers.values()) {
      for (const timer of typing.values()) clearTimeout(timer);
    }
    this.typingTimers.clear();
    this.groups.clear();
    this.messages.clear();
    this.active = null;
    this.emitChange();
  }

  dispose(): void {
    for (const id of this.ackTimers.keys()) this.clearAckTimer(id);
    for (const typing of this.typingTimers.values()) {
      for (const timer of typing.values()) clearTimeout(timer);
    }
    this.typingTimers.clear();
  }

  private emitChange(): void {
    this.events.onChange?.();
  }
}