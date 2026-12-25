import type { DeviceIdentity } from "./device-identity.ts";
// Groups without a relay (0.10).
//
// Every member sends to every other member over the existing pairwise
// DataChannels; nobody relays for anybody, so a group goes on when the person who
// made it is gone. The signaling server is never involved. Membership is an
// immutable snapshot taken when the group is made. A message for someone who is away
// waits on its author's device and goes out when that person's link opens.

import type { Profile } from "./profile.ts";
import { randomId, safeAvatar } from "./profile.ts";
import type {
  ChatStorage,
  GroupMember,
  GroupRecord,
  GroupState,
  MessageRecord,
} from "./storage.ts";
import { byMessageOrder } from "./idb-storage.ts";
import { PieceAssembler, pieceFrames } from "./pieces.ts";
import {
  decodeFrame,
  encodeFrame,
  parseLinkCard,
  parseSticker,
  GROUP_ABOUT_MAX,
  GROUP_HAVE_MAX,
  GROUP_MEMBERS_MAX,
  validMessageText, validRich,
  type Frame,
  type LinkCard,
  type Sticker,
  type GroupAckFrame,
  type GroupHaveFrame,
  type GroupInfoFrame,
  type GroupInviteFrame,
  type GroupMessageFrame,
  type GroupSystemFrame,
  type GroupTypingFrame,
  type GroupFrame,
} from "./wire.ts";
import { isSilent, parseApp, reactionText, type AppPayload } from "./app-message.ts";
import { invitePreview, ownStepPreview, stepNotice } from "./games.ts";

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
  identity?: DeviceIdentity;
  profile: Profile;
  room: string;
  transport: GroupTransport;
  events?: GroupEvents;
  now?: () => number;
  typingThrottleMs?: number;
  typingTtlMs?: number;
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

/** New groups one person may start for us in a window; further ones in that time are ignored. */
export const INVITES_PER_WINDOW = 10;
const INVITE_WINDOW_MS = 10 * 60_000;
/** How far ahead of our own clock another person's clock may be for a group change to count. */
export const INFO_CLOCK_SKEW_MS = 5 * 60_000;

export class GroupManager {
  private readonly storage: ChatStorage;
  private readonly identity?: DeviceIdentity;
  profile: Profile;
  room: string;
  private readonly transport: GroupTransport;
  private readonly events: GroupEvents;
  private readonly now: () => number;
  private readonly typingThrottleMs: number;
  private readonly typingTtlMs: number;

  private groups = new Map<string, GroupRecord>();
  private messages = new Map<string, MessageRecord[]>();
  // Reserve IDs and sequence numbers immediately. Reconnects and relays must
  // never treat an unfinished IndexedDB transaction as proof of delivery.
  private readonly persisting = new Set<MessageRecord>();
  private active: string | null = null;
  private typingTimers = new Map<string, Map<string, ReturnType<typeof setTimeout>>>();
  private typingSentAt = new Map<string, number>();
  private readonly pieces = new PieceAssembler<GroupMessageFrame>(() => this.now());
  /** When each person last started a group for us, so one person cannot fill this browser with them. */
  private readonly invitedAt = new Map<string, number[]>();

  constructor(options: GroupManagerOptions) {
    this.storage = options.storage;
    this.identity = options.identity;
    this.profile = options.profile;
    this.room = options.room;
    this.transport = options.transport;
    this.events = options.events ?? {};
    this.now = options.now ?? (() => Date.now());
    this.typingThrottleMs = options.typingThrottleMs ?? 1_500;
    this.typingTtlMs = options.typingTtlMs ?? 4_000;
  }

  async init(): Promise<void> {
    const groups = await this.storage.listGroups();
    for (const stored of groups) {
      const group = { ...stored, members: stored.members.map((m) => ({ ...m })) };
      // A group made under 0.9 may be marked unavailable because its creator was away. There is
      // no creator to wait for now.
      if (group.state === "unavailable") group.state = "active";
      await this.storage.putGroup(group);
      this.groups.set(group.id, group);
      if (group.state !== "left") {
        const messages = await this.storage.listMessages(group.id);
        for (const message of messages) {
          if (this.identity && message.direction === "out" && message.senderId === this.profile.id &&
              !message.system && !message.expired && (message.state === "queued" || message.state === "sent" || message.state === "pending"))
            message.proof = await this.identity.signMessage("group-msg", this.room, message);
        }
        this.messages.set(group.id, messages);
      }
    }
    this.emitChange();
  }

  listGroups(): GroupRecord[] {
    return [...this.groups.values()].filter((g) => g.state !== "left").sort(
      (a, b) => b.lastMessageAt - a.lastMessageAt || b.createdAt - a.createdAt,
    );
  }

  getGroup(id: string): GroupRecord | undefined {
    return this.groups.get(id);
  }

  getMessages(groupId: string): MessageRecord[] {
    return (this.messages.get(groupId) ?? []).filter((m) => !this.persisting.has(m)).sort(byMessageOrder);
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

  private async storeChatMessage(
    message: MessageRecord,
    group: GroupRecord,
    previous: Pick<GroupRecord, "lastMessageAt" | "lastPreview" | "unread">,
  ): Promise<boolean> {
    const { lastMessageAt, lastPreview, unread } = group;
    this.persisting.add(message);
    this.upsertMessage(message);
    let saved = false;
    try {
      if (this.identity && message.direction === "out" && !message.system)
        message.proof = await this.identity.signMessage("group-msg", this.room, message);
      if (this.groups.get(group.id) === group) saved = await this.saveMessage(message, group);
    } catch (error) {
      this.events.onStorageError?.("signGroupMessage", error);
    }
    this.persisting.delete(message);
    if (this.groups.get(group.id) !== group) return false;
    if (saved) return true;

    const list = this.messages.get(group.id);
    if (list) this.messages.set(group.id, list.filter((m) => m !== message));
    // Preserve later arrivals or a read that happened while storage was busy.
    if (group.lastMessageAt === lastMessageAt && group.lastPreview === lastPreview) {
      group.lastMessageAt = previous.lastMessageAt;
      group.lastPreview = previous.lastPreview;
    }
    if (unread > previous.unread) group.unread = Math.max(0, group.unread - (unread - previous.unread));
    this.emitChange();
    return false;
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
    return this.sendEncoded(profileId, encodeFrame(frame));
  }

  /** Send every frame of a message (one, or a piece each for a long one) to one member. */
  private sendEncodedAll(profileId: string, encoded: string[]): boolean {
    let ok = true;
    for (const frame of encoded) ok = ok && this.sendEncoded(profileId, frame);
    return ok;
  }

  private sendEncoded(profileId: string, encoded: string): boolean {
    const peerId = this.transport.peerIdForProfile(profileId);
    if (!peerId || !this.transport.isOpen(peerId)) return false;
    return this.transport.send(peerId, encoded);
  }

  /** Send one frame to every member who is still in the group and connected now. */
  private broadcast(group: GroupRecord, frame: Frame): void {
    const encoded = encodeFrame(frame);
    for (const member of group.members) {
      if (member.profileId === this.profile.id || member.left) continue;
      this.sendEncoded(member.profileId, encoded);
    }
  }


  async createGroup(name: string, memberProfileIds: string[]): Promise<GroupRecord> {
    const unique = [...new Set(memberProfileIds)].filter((id) => id !== this.profile.id);
    if (unique.length < 1) throw new Error("choose at least one other person");
    // The size limit is not advertised; it is checked here, when someone goes past it.
    if (unique.length + 1 > GROUP_MEMBERS_MAX) throw new Error("This group can't take more people.");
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
    this.broadcast(group, this.inviteFrame(group));
    this.emitChange();
    return group;
  }

  /**
   * What other members need to set the group up. Member photos are left out of a big group's
   * invite: 100 of them would not fit in one message, and each person already has the photos of
   * the people in the room.
   */
  private inviteFrame(group: GroupRecord): GroupInviteFrame {
    const small = group.members.length <= 8;
    return {
      v: 1,
      kind: "group-invite",
      room: this.room,
      conversationId: group.id,
      sender: this.profile.id,
      via: this.profile.id,
      id: `invite-${group.id}`,
      ts: group.createdAt,
      name: group.name,
      hostId: group.hostId,
      members: small ? group.members : group.members.map((m) => ({ ...m, avatar: "" })),
      createdAt: group.createdAt,
      ...(group.infoAt !== undefined && group.infoBy
        ? {
            infoAt: group.infoAt,
            infoBy: group.infoBy,
            ...(group.photo ? { photo: group.photo } : {}),
            ...(group.about ? { about: group.about } : {}),
          }
        : {}),
    };
  }

  /**
   * Change the group's name, picture or description, for everyone. Whatever was set last wins, so
   * two people changing it at once settle on the later change. People who are away get it when
   * their link opens.
   */
  async updateInfo(groupId: string, patch: { name?: string; photo?: string; about?: string }): Promise<GroupRecord> {
    const group = this.groups.get(groupId);
    if (!group || group.state !== "active") throw new Error("unknown group");
    const name = patch.name === undefined ? group.name : patch.name.trim();
    if (name.length === 0 || name.length > 64) throw new Error("group name must be 1–64 characters");
    const photo = patch.photo === undefined ? (group.photo ?? "") : patch.photo;
    if (photo !== "" && !safeAvatar(photo)) throw new Error("invalid group picture");
    const about = patch.about === undefined ? (group.about ?? "") : patch.about.trim();
    if (about.length > GROUP_ABOUT_MAX) throw new Error("description is too long");
    if (name === group.name && photo === (group.photo ?? "") && about === (group.about ?? "")) return group;
    const infoAt = Math.max(this.now(), (group.infoAt ?? 0) + 1);
    this.applyInfo(group, { name, photo, about, infoAt, infoBy: this.profile.id });
    this.broadcast(group, {
      v: 1,
      kind: "group-info",
      room: this.room,
      conversationId: group.id,
      sender: this.profile.id,
      via: this.profile.id,
      id: randomId(),
      ts: this.now(),
      name,
      photo,
      about,
      infoAt,
      infoBy: this.profile.id,
    });
    return group;
  }

  /**
   * Take a change to the name, picture or description if it is later than what is held; say what
   * changed in the chat. Returns whether it was taken.
   */
  private applyInfo(
    group: GroupRecord,
    info: { name: string; photo: string; about: string; infoAt: number; infoBy: string },
  ): boolean {
    // A time well ahead of now would win against every change made after it, for as long as it lasts.
    if (info.infoAt > this.now() + INFO_CLOCK_SKEW_MS) return false;
    const later =
      info.infoAt > (group.infoAt ?? 0) || (info.infoAt === (group.infoAt ?? 0) && info.infoBy > (group.infoBy ?? ""));
    if (!later || !this.isMember(group, info.infoBy)) return false;
    const who = info.infoBy === this.profile.id ? "You" : (group.members.find((m) => m.profileId === info.infoBy)?.nick ?? "Someone");
    const notes: string[] = [];
    if (info.name !== group.name) notes.push(`${who} renamed the group to “${info.name}”`);
    if (info.photo !== (group.photo ?? "")) notes.push(info.photo ? `${who} changed the group picture` : `${who} removed the group picture`);
    if (info.about !== (group.about ?? "")) notes.push(info.about ? `${who} changed the group description` : `${who} removed the group description`);
    group.name = info.name;
    if (info.photo) group.photo = info.photo;
    else delete group.photo;
    if (info.about) group.about = info.about;
    else delete group.about;
    group.infoAt = info.infoAt;
    group.infoBy = info.infoBy;
    if (notes.length > 0) {
      const text = notes.join(". ");
      const notice: MessageRecord = {
        id: `gsys-info-${group.id}-${info.infoAt}`,
        conversationId: group.id,
        direction: "in",
        senderId: info.infoBy,
        authorId: info.infoBy,
        seq: group.relaySeq,
        relaySeq: group.relaySeq,
        ts: Math.min(info.infoAt, this.now()),
        text,
        state: "delivered",
        system: true,
        ackedAt: this.now(),
      };
      this.upsertMessage(notice);
      void this.saveMessage(notice, group);
      group.lastMessageAt = Math.max(group.lastMessageAt, notice.ts);
      group.lastPreview = text;
      if (info.infoBy !== this.profile.id) group.unread = this.active === group.id ? 0 : group.unread + 1;
    }
    void this.saveGroup(group);
    this.emitChange();
    return true;
  }

  private systemMessage(
    group: GroupRecord,
    event: GroupSystemFrame["event"],
    subjectId: string,
    text: string,
    relaySeq: number,
    ts = this.now(),
  ): MessageRecord {
    return {
      id:
        event === "created"
          ? `gsys-created-${group.id}`
          : event === "group-ended"
            ? `gsys-ended-${group.id}`
            : `gsys-${event}-${group.id}-${subjectId}`,
      conversationId: group.id,
      direction: "in",
      senderId: subjectId,
      authorId: subjectId,
      seq: relaySeq,
      relaySeq,
      ts,
      text,
      state: "delivered",
      system: true,
      ackedAt: ts,
    };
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
      if (member.profileId !== this.profile.id && !member.left) receipts[member.profileId] = "pending";
    }
    return receipts;
  }

  /** A time an author put on a message, if it is a believable one; otherwise now. */
  private authorTime(ts: unknown): number {
    const now = this.now();
    return typeof ts === "number" && Number.isFinite(ts) && ts > now - 90 * 86_400_000 && ts <= now + 60_000 ? ts : now;
  }

  /** Send a sticker to the group: a message with empty text. */
  sendSticker(groupId: string, sticker: Sticker): Promise<MessageRecord> {
    return this.sendText(groupId, "", { sticker });
  }

  /**
   * Send text, or a sticker (`options.sticker`, text ignored). A link card
   * (`options.link`) rides along with text that contains its link. Every member gets it
   * straight from here; anyone who is away gets it when they are back.
   */
  async sendText(
    groupId: string,
    text: string,
    options: { sticker?: Sticker; link?: LinkCard; rich?: string; app?: AppPayload } = {},
  ): Promise<MessageRecord> {
    let { sticker, link, rich } = options;
    const app = options.app === undefined ? undefined : parseApp(options.app);
    if (app === null) throw new Error("invalid app message");
    const group = this.groups.get(groupId);
    if (!group || group.state === "left") throw new Error("unknown group");
    if (group.state !== "active") throw new Error("group is unavailable");
    if (app?.t === "game-invite" && !this.isMember(group, app.to)) throw new Error("They are not in this group.");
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
    if (app?.t === "react") text = reactionText(app.e);
    const now = this.now();
    group.relaySeq += 1;
    const message: MessageRecord = {
      id: randomId(),
      conversationId: groupId,
      direction: "out",
      senderId: this.profile.id,
      authorId: this.profile.id,
      seq: this.nextAuthorSeq(groupId),
      relaySeq: group.relaySeq,
      ts: now,
      text,
      state: "queued",
      receipts: this.receiptsFor(group),
      ...(sticker ? { sticker } : {}),
      ...(link ? { link } : {}),
      ...(rich ? { rich } : {}),
      ...(app ? { app } : {}),
    };
    const previous = { lastMessageAt: group.lastMessageAt, lastPreview: group.lastPreview, unread: group.unread };
    if (!isSilent(message)) {
      group.lastMessageAt = now;
      group.lastPreview = invitePreview(app) ?? preview(text, sticker);
    } else {
      group.lastPreview = ownStepPreview(group.lastPreview, this.messages.get(group.id) ?? [], message, this.profile.id) ?? group.lastPreview;
    }
    if (!(await this.storeChatMessage(message, group, previous))) {
      throw new Error("Couldn’t save the group message. Check device storage and try again.");
    }
    this.deliver(group, message);
    this.emitChange();
    return message;
  }

  private messageFrame(group: GroupRecord, message: MessageRecord, via = this.profile.id): GroupMessageFrame {
    return {
      v: 1,
      kind: "group-msg",
      room: this.room,
      conversationId: group.id,
      sender: message.authorId ?? message.senderId,
      via,
      id: message.id,
      ts: message.ts,
      seq: message.seq,
      relaySeq: message.relaySeq ?? 0,
      text: message.app?.t === "react" ? reactionText(message.app.e) : message.text,
      ...(message.proof ? { proof: message.proof } : {}),
      ...(message.sticker ? { sticker: message.sticker } : {}),
      ...(message.link ? { link: message.link } : {}),
      ...(message.rich ? { rich: message.rich } : {}),
      ...(message.app ? { app: message.app } : {}),
    };
  }

  /** The frames a message goes out in: one, or a piece each when it is long. */
  private messageFrames(group: GroupRecord, message: MessageRecord, via = this.profile.id): string[] {
    const frame = this.messageFrame(group, message, via);
    return pieceFrames(frame, ({ rich: _r, link: _l, ...plain }) => plain).map((f) => encodeFrame(f));
  }

  /**
   * Send one of my messages to every member who has not acknowledged it and is connected now.
   * A member who is away is tried again when their link opens.
   */
  private deliver(group: GroupRecord, message: MessageRecord, onlyProfileId?: string): void {
    if (!message.receipts || this.persisting.has(message) || (this.identity && !message.proof)) return;
    const encoded = this.messageFrames(group, message);
    let reached = false;
    for (const [profileId, receipt] of Object.entries(message.receipts)) {
      if (receipt === "delivered" || (onlyProfileId !== undefined && profileId !== onlyProfileId)) continue;
      if (this.sendEncodedAll(profileId, encoded)) reached = true;
    }
    if (reached && message.state === "queued") {
      message.state = "sent";
      void this.storage.patchMessage(message.id, { state: "sent" });
    }
  }

  async retry(messageId: string): Promise<MessageRecord | undefined> {
    for (const [groupId, list] of this.messages) {
      const message = list.find((m) => m.id === messageId);
      if (!message || message.direction !== "out" || message.state !== "failed") continue;
      const group = this.groups.get(groupId);
      if (!group || group.state !== "active") return message;
      if (this.identity) message.proof = await this.identity.signMessage("group-msg", this.room, message);
      message.state = "queued";
      message.error = undefined;
      await this.storage.patchMessage(message.id, { state: "queued", error: undefined });
      this.deliver(group, message);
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
    if (!group || group.state === "left") return;
    // Only people in the group are listened to, whoever else is in the room.
    if (!this.isMember(group, peerProfileId)) return;
    switch (frame.kind) {
      case "group-msg":
        // From its author, or passed on by another member who has it (see handleHave).
        if (this.isMember(group, frame.sender) && frame.sender !== this.profile.id) {
          // Pieces of one message are put together per sender of the pieces, so two members passing
          // on the same message never mix.
          const whole = this.pieces.add(`${peerProfileId}|${frame.sender}`, frame, peerProfileId);
          if (whole && this.identity) {
            void this.identity.accepts(whole).catch(() => false).then((valid) => {
              if (this.groups.get(group.id) !== group || group.state === "left") return;
              if (valid) this.handleMessage(group, whole);
              else this.events.onNotice?.("Blocked a group message with an unknown or invalid signature.");
            });
          } else if (whole) this.handleMessage(group, whole);
        }
        break;
      case "group-ack":
        if (frame.recipientId === peerProfileId) this.handleAck(group, frame);
        break;
      case "group-typing":
        // Typing is only ever said by the one typing.
        if (frame.sender === peerProfileId) this.noteTyping(group.id, frame.sender, frame.typing);
        break;
      case "group-system":
        this.handleSystem(group, frame, peerProfileId);
        break;
      case "group-have":
        this.handleHave(group, frame, peerProfileId);
        break;
      case "group-info":
        // Said by whoever changed it; a change passed on later by someone else comes in an invite.
        if (frame.sender === peerProfileId && frame.infoBy === peerProfileId && group.state === "active") {
          this.applyInfo(group, { name: frame.name, photo: frame.photo, about: frame.about, infoAt: frame.infoAt, infoBy: frame.infoBy });
        }
        break;
      default:
        break;
    }
  }

  private handleInvite(frame: GroupInviteFrame): void {
    if (frame.sender !== frame.via) return;
    const known = this.groups.get(frame.conversationId);
    if (known) {
      // A member who has the group, sent again: it may carry a later name, picture or description.
      if (known.state === "active" && this.isMember(known, frame.sender) && frame.infoAt !== undefined && frame.infoBy) {
        this.applyInfo(known, {
          name: frame.name,
          photo: frame.photo ?? "",
          about: frame.about ?? "",
          infoAt: frame.infoAt,
          infoBy: frame.infoBy,
        });
      }
      return;
    }
    if (frame.members.length > GROUP_MEMBERS_MAX) return;
    if (!frame.members.some((m) => m.profileId === this.profile.id)) return;
    if (!frame.members.some((m) => m.profileId === frame.sender)) return;
    if (!frame.members.some((m) => m.profileId === frame.hostId)) return;
    const now = this.now();
    if (!this.allowNewGroupFrom(frame.sender, now)) return;
    const members = frame.members.map((m) => ({
      ...m,
      avatar: m.avatar || this.transport.peerInfo(m.profileId)?.avatar || "",
    }));
    const group: GroupRecord = {
      id: frame.conversationId,
      room: this.room,
      name: frame.name,
      hostId: frame.hostId,
      members,
      createdAt: frame.createdAt,
      relaySeq: 0,
      state: "active",
      lastMessageAt: now,
      lastPreview: `${members.find((m) => m.profileId === frame.hostId)?.nick ?? "Someone"} created the group`,
      unread: 1,
      draft: "",
      ...(frame.infoAt !== undefined && frame.infoBy
        ? {
            infoAt: frame.infoAt,
            infoBy: frame.infoBy,
            ...(frame.photo ? { photo: frame.photo } : {}),
            ...(frame.about ? { about: frame.about } : {}),
          }
        : {}),
    };
    const system = this.systemMessage(group, "created", frame.hostId, group.lastPreview, 0, frame.createdAt);
    this.groups.set(group.id, group);
    this.messages.set(group.id, [system]);
    void this.saveGroup(group);
    void this.saveMessage(system, group);
    // A group we were not told of until now: ask to be brought up to date.
    this.sendHave(group, frame.sender);
    this.emitChange();
  }

  /** Several groups from one person in a short while is a person making groups; hundreds is not. */
  private allowNewGroupFrom(sender: string, now: number): boolean {
    const recent = (this.invitedAt.get(sender) ?? []).filter((t) => now - t < INVITE_WINDOW_MS);
    if (recent.length >= INVITES_PER_WINDOW) {
      this.invitedAt.set(sender, recent);
      return false;
    }
    recent.push(now);
    this.invitedAt.set(sender, recent);
    return true;
  }

  private handleMessage(group: GroupRecord, frame: GroupMessageFrame): void {
    const existing = (this.messages.get(group.id) ?? []).find((m) => m.id === frame.id);
    if (existing) {
      // A copy we already have: say so again, so the author stops trying.
      if (!this.persisting.has(existing)) this.sendAck(group, existing);
      return;
    }
    const now = this.now();
    const ts = this.authorTime(frame.ts);
    const message: MessageRecord = {
      id: frame.id,
      conversationId: group.id,
      direction: "in",
      senderId: frame.sender,
      authorId: frame.sender,
      seq: frame.seq,
      relaySeq: frame.relaySeq,
      ts,
      text: frame.app?.t === "react" ? reactionText(frame.app.e) : frame.text,
      state: "delivered",
      ackedAt: now,
      ...(frame.proof ? { proof: frame.proof } : {}),
      ...(frame.sticker ? { sticker: frame.sticker } : {}),
      ...(frame.link ? { link: frame.link } : {}),
      ...(frame.rich ? { rich: frame.rich } : {}),
      ...(frame.app ? { app: frame.app } : {}),
    };
    // A counter every member moves forward, so what a person writes next is after what they saw.
    group.relaySeq = Math.max(group.relaySeq, frame.relaySeq);
    const previous = { lastMessageAt: group.lastMessageAt, lastPreview: group.lastPreview, unread: group.unread };
    const silent = isSilent(message);
    const notice = silent ? stepNotice(this.messages.get(group.id) ?? [], message, this.profile.id) : null;
    if (notice) {
      group.lastMessageAt = Math.max(group.lastMessageAt, ts);
      group.lastPreview = notice;
      group.unread = this.active === group.id ? 0 : Math.max(group.unread, 1);
    }
    if (!silent) {
      if (ts >= group.lastMessageAt) {
        group.lastMessageAt = ts;
        group.lastPreview = invitePreview(frame.app) ?? preview(frame.text, frame.sticker);
      }
      group.unread = this.active === group.id ? 0 : group.unread + 1;
    }
    void this.storeChatMessage(message, group, previous).then((ok) => {
      if (!ok) return;
      this.sendAck(group, message);
      // Only what was just written makes a sound; a late one is simply there.
      if (!silent && now - ts < 30_000) this.events.onMessage?.(message, group);
      this.emitChange();
    });
  }

  private sendAck(group: GroupRecord, message: MessageRecord): void {
    this.sendToProfile(message.authorId ?? message.senderId, {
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

  private handleAck(group: GroupRecord, frame: GroupAckFrame): void {
    const message = (this.messages.get(group.id) ?? []).find((m) => m.id === frame.ackId);
    if (!message || this.persisting.has(message) || message.authorId !== this.profile.id || message.direction !== "out") return;
    if (!message.receipts || !message.receipts[frame.recipientId]) return;
    message.receipts[frame.recipientId] = "delivered";
    const values = Object.values(message.receipts);
    if (values.every((v) => v === "delivered")) {
      message.state = "delivered";
      message.ackedAt = this.now();
    } else if (message.state === "queued") {
      message.state = "sent";
    }
    void this.storage.patchMessage(message.id, {
      receipts: message.receipts,
      state: message.state,
      ackedAt: message.ackedAt,
    });
    this.emitChange();
  }

  private handleSystem(group: GroupRecord, frame: GroupSystemFrame, fromProfileId: string): void {
    // Someone leaving says it themselves; nobody can say it for them.
    if (frame.event !== "member-left" || frame.subjectId !== fromProfileId || frame.sender !== fromProfileId) return;
    if ((this.messages.get(group.id) ?? []).some((m) => m.id === frame.id)) return;
    const member = group.members.find((m) => m.profileId === fromProfileId);
    if (!member || member.left) return;
    this.markLeft(group, member, frame.id, this.authorTime(frame.ts));
  }

  /** Note that a member left the group: say so in the chat, and stop waiting for them. */
  private markLeft(group: GroupRecord, member: GroupMember, id: string, ts: number): void {
    member.left = true;
    const text = `${member.nick} left`;
    const message = this.systemMessage(group, "member-left", member.profileId, text, group.relaySeq, ts);
    message.id = id;
    // A message nobody else is missing counts as delivered.
    for (const sent of this.messages.get(group.id) ?? []) {
      if (sent.direction === "out" && sent.receipts && sent.receipts[member.profileId] === "pending") {
        delete sent.receipts[member.profileId];
        if (Object.values(sent.receipts).every((v) => v === "delivered")) sent.state = "delivered";
        void this.storage.patchMessage(sent.id, { receipts: sent.receipts, state: sent.state });
      }
    }
    group.lastMessageAt = Math.max(group.lastMessageAt, message.ts);
    group.lastPreview = text;
    group.unread = this.active === group.id ? 0 : group.unread + 1;
    this.upsertMessage(message);
    void this.saveGroup(group);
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
    this.broadcast(group, frame);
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

  async setPinned(groupId: string, pinnedAt: number | undefined): Promise<void> {
    const group = this.groups.get(groupId);
    if (!group) return;
    group.pinnedAt = pinnedAt;
    this.emitChange();
    await this.storage.patchGroup(groupId, { pinnedAt });
  }

  async setDraft(groupId: string, draft: string): Promise<void> {
    const group = this.groups.get(groupId);
    if (!group) return;
    group.draft = draft;
    await this.storage.patchGroup(groupId, { draft });
  }

  /**
   * A member's link opened: send them what of mine they have not acknowledged, the group itself
   * in case they never got it, and what I hold of it, so each can send the other what is missing.
   */
  handlePeerOpen(profileId: string): void {
    for (const group of this.groups.values()) {
      if (group.state !== "active" || !this.isMember(group, profileId)) continue;
      const member = group.members.find((m) => m.profileId === profileId);
      if (member?.left) continue;
      for (const message of this.messages.get(group.id) ?? []) {
        if (message.direction !== "out" || message.system) continue;
        if (message.receipts?.[profileId] === "pending") this.deliver(group, message, profileId);
      }
      this.sendToProfile(profileId, this.inviteFrame(group));
      this.sendHave(group, profileId);
    }
  }

  /** The latest messages worth sending, oldest first. */
  private latest(groupId: string): MessageRecord[] {
    return this.getMessages(groupId).filter((m) => !m.system).slice(-GROUP_HAVE_MAX);
  }

  private sendHave(group: GroupRecord, profileId: string): void {
    this.sendToProfile(profileId, {
      v: 1,
      kind: "group-have",
      room: this.room,
      conversationId: group.id,
      sender: this.profile.id,
      via: this.profile.id,
      id: randomId(),
      ts: this.now(),
      have: this.latest(group.id).map((m) => m.id),
      left: group.members.filter((m) => m.left).map((m) => m.profileId),
    });
  }

  /** A member says what they hold: note who left, and send what they lack. */
  private handleHave(group: GroupRecord, frame: GroupHaveFrame, fromProfileId: string): void {
    if (frame.sender !== fromProfileId) return;
    for (const profileId of frame.left) {
      if (this.identity && profileId !== fromProfileId) continue;
      if (profileId === this.profile.id) continue;
      const member = group.members.find((m) => m.profileId === profileId);
      if (member && !member.left) this.markLeft(group, member, `gsys-member-left-${group.id}-${profileId}`, this.now());
    }
    const has = new Set(frame.have);
    for (const message of this.latest(group.id)) {
      if (this.identity && !message.proof) continue;
      if (has.has(message.id) || (message.authorId ?? message.senderId) === fromProfileId) continue;
      // Sent as it was written: the author's id, time and counter, and mine as the one passing it on.
      if (!this.sendEncodedAll(fromProfileId, this.messageFrames(group, message))) break;
    }
  }

  /** A member's link closed. Nothing waits on it: what they miss goes out when they are back. */
  handlePeerClose(_profileId: string): void {}

  /**
   * Remove the chat, which leaves the group: the others are told, and a small record stays so
   * that nobody who catches this device up can bring the group back.
   */
  async clearGroup(groupId: string): Promise<void> {
    const group = this.groups.get(groupId);
    if (group && group.state === "active") {
      this.broadcast(group, {
        v: 1,
        kind: "group-system",
        room: this.room,
        conversationId: groupId,
        sender: this.profile.id,
        via: this.profile.id,
        id: `gsys-member-left-${groupId}-${this.profile.id}`,
        ts: this.now(),
        relaySeq: group.relaySeq,
        event: "member-left",
        subjectId: this.profile.id,
        text: `${this.profile.nick} left`,
      });
    }
    const typing = this.typingTimers.get(groupId);
    if (typing) {
      for (const timer of typing.values()) clearTimeout(timer);
      this.typingTimers.delete(groupId);
    }
    await this.storage.clearConversation(groupId);
    if (group) {
      const left: GroupRecord = {
        id: group.id,
        room: group.room,
        name: "",
        hostId: this.profile.id,
        members: [{ profileId: this.profile.id, nick: this.profile.nick, avatar: "" }],
        createdAt: group.createdAt,
        relaySeq: 0,
        state: "left",
        lastMessageAt: 0,
        lastPreview: "",
        unread: 0,
        draft: "",
      };
      this.groups.set(groupId, left);
      await this.saveGroup(left);
    } else {
      this.groups.delete(groupId);
    }
    this.messages.delete(groupId);
    if (this.active === groupId) this.active = null;
    this.emitChange();
  }

  async clearAll(): Promise<void> {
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
    for (const typing of this.typingTimers.values()) {
      for (const timer of typing.values()) clearTimeout(timer);
    }
    this.typingTimers.clear();
  }

  private emitChange(): void {
    this.events.onChange?.();
  }
}