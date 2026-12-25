// History move (0.5 phase 8): bring chat history to another browser, either
// from an export file or straight from the old device over the LAN.
//
// Both paths carry the same JSON: the export format (`app: "lanchat"`,
// version 1) plus, since 0.5, the profile and the person's custom stickers.
// Everything in it is untrusted: each record is rebuilt field by field and
// anything out of shape is skipped. Disappearing messages and files are
// never moved. Import merges: records whose id already exists are skipped.
//
// History belongs to a profile id (direct chat ids are built from both
// people's ids), so importing someone else's history on a browser that
// already has its own is refused. A browser with no history takes over the
// imported profile instead: that is what moving to a new device means.

import type { Profile } from "./profile.ts";
import { parseApp, reactionText } from "./app-message.ts";
import { safeAvatar, validNick } from "./profile.ts";
import type {
  Conversation,
  CustomSticker,
  ExportData,
  FileRecord,
  FileTransferState,
  GroupMember,
  GroupRecord,
  GroupState,
  MessageRecord,
  MessageState,
} from "./storage.ts";
import {
  MAX_FILE_BYTES,
  GROUP_ABOUT_MAX,
  GROUP_MEMBERS_MAX,
  CHUNK_BYTES,
  parseLinkCard,
  parseSticker,
  safeFileType,
  sanitizeFileName,
  validSha256,
  validStickerData,
  validMessageText,
  validTimer,
  validRich,
} from "./wire.ts";
import { MAX_CUSTOM_STICKERS } from "./stickers.ts";

/** Largest history accepted, in characters of JSON. */
export const HISTORY_MAX_CHARS = 64 * 1024 * 1024;
const LIST_MAX = 200_000;
const ID_MAX = 200;
const SHORT_MAX = 200;

/** The profile carried with a history (no timestamps). */
export interface HistoryProfile {
  id: string;
  nick: string;
  avatar: string;
}

/** A validated history, ready to merge. Files never carry bytes. */
export interface HistoryData {
  profile?: HistoryProfile;
  conversations: Conversation[];
  groups: GroupRecord[];
  messages: MessageRecord[];
  files: FileRecord[];
  stickers: CustomSticker[];
}

export type { ImportResult as ImportCounts } from "./storage.ts";

/** What is sent or saved: the export plus profile and stickers. */
export type HistoryBundle = ExportData & { profile?: HistoryProfile; stickers?: CustomSticker[] };

type Obj = Record<string, unknown>;

const isObj = (value: unknown): value is Obj => value !== null && typeof value === "object" && !Array.isArray(value);
const str = (value: unknown, max = SHORT_MAX): value is string =>
  typeof value === "string" && value.length <= max;
const id = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= ID_MAX;
const time = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const MESSAGE_STATES = new Set<MessageState>(["queued", "pending", "sent", "delivered", "failed"]);
const FILE_STATES = new Set<FileTransferState>([
  "offering", "waiting", "sending", "receiving", "complete", "declined", "cancelled", "interrupted", "failed",
]);
const GROUP_STATES = new Set<GroupState>(["active", "unavailable", "ended", "left"]);
const RECIPIENT_STATES = new Set(["pending", "accepted", "declined", "complete", "failed"]);

function cleanProfile(value: unknown): HistoryProfile | undefined {
  if (!isObj(value) || !id(value.id) || value.id.length > 64 || !validNick(value.nick)) return undefined;
  return { id: value.id, nick: value.nick.trim(), avatar: safeAvatar(value.avatar) ? value.avatar : "" };
}

function cleanConversation(o: unknown): Conversation | null {
  if (!isObj(o) || !id(o.id) || !o.id.startsWith("dm:") || !id(o.peerId)) return null;
  if (!str(o.nick, 64) || !str(o.room, 32) || !str(o.lastPreview, 400) || !str(o.draft, 16_384)) return null;
  if (!time(o.createdAt) || !time(o.updatedAt) || !time(o.lastMessageAt) || !count(o.unread)) return null;
  const conversation: Conversation = {
    id: o.id,
    peerId: o.peerId,
    nick: o.nick,
    avatar: safeAvatar(o.avatar) ? o.avatar : "",
    room: o.room,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
    lastMessageAt: o.lastMessageAt,
    lastPreview: o.lastPreview,
    unread: o.unread,
    draft: o.draft,
    ...(time(o.pinnedAt) ? { pinnedAt: o.pinnedAt } : {}),
  };
  if (validTimer(o.disappearAfter) && count(o.timerVersion) && id(o.timerBy)) {
    conversation.disappearAfter = o.disappearAfter;
    conversation.timerVersion = o.timerVersion;
    conversation.timerBy = o.timerBy;
  }
  return conversation;
}

function cleanMember(o: unknown): GroupMember | null {
  if (!isObj(o) || !id(o.profileId) || !str(o.nick, 64)) return null;
  return {
    profileId: o.profileId,
    nick: o.nick,
    avatar: safeAvatar(o.avatar) ? o.avatar : "",
    ...(o.left === true ? { left: true } : {}),
  };
}

function cleanGroup(o: unknown): GroupRecord | null {
  if (!isObj(o) || !id(o.id) || !o.id.startsWith("grp:") || !id(o.hostId) || !str(o.room, 32) || !str(o.name, 64)) {
    return null;
  }
  if (!Array.isArray(o.members) || o.members.length === 0 || o.members.length > GROUP_MEMBERS_MAX) return null;
  const members = o.members.map(cleanMember);
  if (members.some((m) => m === null)) return null;
  if (!time(o.createdAt) || !count(o.relaySeq) || !time(o.lastMessageAt) || !count(o.unread)) return null;
  if (!GROUP_STATES.has(o.state as GroupState) || !str(o.lastPreview, 400) || !str(o.draft, 16_384)) return null;
  return {
    id: o.id,
    room: o.room,
    name: o.name,
    hostId: o.hostId,
    members: members as GroupMember[],
    createdAt: o.createdAt,
    relaySeq: o.relaySeq,
    ...(safeAvatar(o.photo) ? { photo: o.photo } : {}),
    ...(typeof o.about === "string" && o.about.length > 0 && o.about.length <= GROUP_ABOUT_MAX ? { about: o.about } : {}),
    ...(count(o.infoAt) && id(o.infoBy) ? { infoAt: o.infoAt, infoBy: o.infoBy } : {}),
    state: o.state as GroupState,
    lastMessageAt: o.lastMessageAt,
    lastPreview: o.lastPreview,
    unread: o.unread,
    draft: o.draft,
    ...(time(o.pinnedAt) ? { pinnedAt: o.pinnedAt } : {}),
  };
}

function cleanMessage(o: unknown): MessageRecord | null {
  if (!isObj(o) || !id(o.id) || !id(o.conversationId) || !id(o.senderId)) return null;
  // Disappearing messages and their tombstones never move.
  if (o.ttl !== undefined || o.expired !== undefined || o.expiresAt !== undefined) return null;
  if (o.direction !== "in" && o.direction !== "out") return null;
  if (!count(o.seq) || !time(o.ts) || !validMessageText(o.text) || !MESSAGE_STATES.has(o.state as MessageState)) return null;
  const message: MessageRecord = {
    id: o.id,
    conversationId: o.conversationId,
    direction: o.direction,
    senderId: o.senderId,
    seq: o.seq,
    ts: o.ts,
    text: o.text,
    state: o.state as MessageState,
  };
  if (str(o.error)) message.error = o.error;
  if (time(o.ackedAt)) message.ackedAt = o.ackedAt;
  if (count(o.relaySeq)) message.relaySeq = o.relaySeq;
  if (id(o.authorId)) message.authorId = o.authorId;
  if (o.system === true) message.system = true;
  if (isObj(o.receipts)) {
    const receipts: Record<string, "pending" | "delivered"> = {};
    for (const [key, value] of Object.entries(o.receipts).slice(0, GROUP_MEMBERS_MAX)) {
      if (id(key) && (value === "pending" || value === "delivered")) receipts[key] = value;
    }
    message.receipts = receipts;
  }
  if (o.sticker !== undefined) {
    const sticker = parseSticker(o.sticker);
    if (!sticker) return null;
    message.sticker = sticker;
  }
  if (o.link !== undefined) {
    const link = parseLinkCard(o.link);
    if (!link) return null;
    message.link = link;
  }
  if (validRich(o.rich)) message.rich = o.rich;
  if (o.timer !== undefined) {
    if (!validTimer(o.timer) || !count(o.timerVersion)) return null;
    message.timer = o.timer;
    message.timerVersion = o.timerVersion;
  }
  if (!message.system && !message.sticker && !message.link && !message.rich && message.timer === undefined) {
    const app = parseApp(o.app);
    if (app) message.app = app;
    if (app?.t === "react") message.text = reactionText(app.e);
  }
  // A backup is untrusted input. Never sign or transmit its pending content
  // automatically under the receiving device's identity.
  if (message.direction === "out" && message.state !== "delivered") {
    message.state = "failed";
    message.error = "Imported message. Review before retrying.";
  }
  return message;
}

function cleanFile(o: unknown): FileRecord | null {
  if (!isObj(o) || !id(o.id) || !id(o.conversationId) || o.ttl !== undefined || o.expiresAt !== undefined) return null;
  if (o.direction !== "in" && o.direction !== "out") return null;
  // A direct transfer has no hash until it ends, and no size cap of its own.
  if (!count(o.size) || (o.sha256 !== "" && !validSha256(o.sha256))) return null;
  if (o.conversationId.startsWith("grp:") && o.size > MAX_FILE_BYTES) return null;
  if (!count(o.chunkSize) || o.chunkSize > CHUNK_BYTES || !count(o.totalChunks) || !count(o.progress)) return null;
  if (!FILE_STATES.has(o.state as FileTransferState) || !time(o.createdAt) || !time(o.updatedAt)) return null;
  const state = o.state as FileTransferState;
  const file: FileRecord = {
    id: o.id,
    conversationId: o.conversationId,
    direction: o.direction,
    name: sanitizeFileName(o.name),
    size: o.size,
    type: safeFileType(o.type),
    sha256: o.sha256 as string,
    chunkSize: o.chunkSize,
    totalChunks: o.totalChunks,
    // A transfer that was moving on the old device cannot resume here.
    state: state === "offering" || state === "waiting" || state === "sending" || state === "receiving" ? "interrupted" : state,
    progress: Math.min(o.progress, o.size),
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
  };
  if (str(o.error)) file.error = o.error;
  if (id(o.authorId)) file.authorId = o.authorId;
  if (isObj(o.groupRecipients)) {
    const recipients: NonNullable<FileRecord["groupRecipients"]> = {};
    for (const [key, value] of Object.entries(o.groupRecipients).slice(0, GROUP_MEMBERS_MAX)) {
      if (id(key) && RECIPIENT_STATES.has(value as string)) recipients[key] = value as "pending";
    }
    file.groupRecipients = recipients;
  }
  return file;
}

function cleanSticker(o: unknown): CustomSticker | null {
  if (!isObj(o) || !id(o.id) || !validStickerData(o.data) || !time(o.createdAt)) return null;
  return { id: o.id, data: o.data, createdAt: o.createdAt };
}

function list(value: unknown): unknown[] | null {
  return Array.isArray(value) && value.length <= LIST_MAX ? value : null;
}

function cleanList<T>(value: unknown, clean: (o: unknown) => T | null): T[] {
  const out: T[] = [];
  for (const item of list(value) ?? []) {
    const record = clean(item);
    if (record) out.push(record);
  }
  return out;
}

/**
 * Validate an untrusted history (parsed JSON). Returns the clean records, or
 * an error message for anything that is not a LAN Chat history at all.
 */
export function parseHistory(raw: unknown): HistoryData | string {
  if (!isObj(raw) || raw.app !== "lanchat" || raw.version !== 1) return "This is not a LAN Chat history file.";
  if (!list(raw.conversations) || !list(raw.groups) || !list(raw.messages) || !list(raw.files)) {
    return "This history file is damaged or too large.";
  }
  const conversations = cleanList(raw.conversations, cleanConversation);
  const groups = cleanList(raw.groups, cleanGroup);
  const chats = new Set([...conversations.map((c) => c.id), ...groups.map((g) => g.id)]);
  // Messages and files must belong to a chat in the same file.
  const messages = cleanList(raw.messages, cleanMessage).filter((m) => chats.has(m.conversationId));
  const files = cleanList(raw.files, cleanFile).filter((f) => chats.has(f.conversationId));
  const stickers = cleanList(raw.stickers, cleanSticker).slice(0, MAX_CUSTOM_STICKERS);
  const profile = cleanProfile(raw.profile);
  return { ...(profile ? { profile } : {}), conversations, groups, messages, files, stickers };
}

/**
 * The profile id the history belongs to: the one carried with it, or the
 * id that every direct chat id shares with its peer. Undefined when there
 * is nothing to tell (no profile, no direct chats); null if it disagrees.
 */
export function historyOwner(data: HistoryData): string | null | undefined {
  const owners = new Set<string>();
  if (data.profile) owners.add(data.profile.id);
  for (const conversation of data.conversations) {
    const ids = conversation.id.slice(3).split("|");
    if (ids.length !== 2 || !ids.includes(conversation.peerId)) return null;
    owners.add(ids[0] === conversation.peerId ? ids[1]! : ids[0]!);
  }
  for (const message of data.messages) if (message.direction === "out" && !message.system) owners.add(message.senderId);
  if (owners.size > 1) return null;
  return owners.values().next().value;
}

export interface ImportPlan {
  data: HistoryData;
  /** Profile this browser should use after the import (may be unchanged). */
  profile: Profile;
  /** True when the browser takes over the moved profile id. */
  takesOver: boolean;
}

/**
 * Decide whether a history can be merged into this browser. Throws with a
 * message for the person when it cannot.
 */
export function planImport(data: HistoryData, current: Profile, hasHistory: boolean, now = Date.now()): ImportPlan {
  const owner = historyOwner(data);
  if (owner === null) throw new Error("This history file mixes more than one profile.");
  if (data.conversations.length + data.groups.length === 0 && data.stickers.length === 0) {
    throw new Error("This history is empty.");
  }
  if (owner === undefined || owner === current.id) {
    return { data, profile: current, takesOver: false };
  }
  if (hasHistory) {
    throw new Error(
      "This browser already has chats of its own. Clear its history first (Settings → Clear all history), or import on a new device.",
    );
  }
  const moved = data.profile;
  return {
    data,
    takesOver: true,
    profile: {
      id: owner,
      nick: moved?.nick ?? current.nick,
      avatar: moved?.avatar ?? current.avatar,
      createdAt: current.createdAt,
      updatedAt: now,
    },
  };
}

/** Read an export file's text. Throws with a message for the person. */
export function readHistoryText(text: string): HistoryData {
  if (text.length > HISTORY_MAX_CHARS) throw new Error("This history file is too large (64 MiB at most).");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("This is not a LAN Chat history file.");
  }
  const data = parseHistory(raw);
  if (typeof data === "string") throw new Error(data);
  return data;
}
