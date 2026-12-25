// Storage contracts shared by the IndexedDB implementation, the in-memory
// test implementation, and the messaging/file state machines.

import type { AppPayload } from "./app-message.ts";
import type { LinkCard, Sticker } from "./wire.ts";

/**
 * `queued`: a direct message written while the other person was offline. It
 * waits on this device and is sent when they are next connected (0.5).
 */
export type MessageState = "queued" | "pending" | "sent" | "delivered" | "failed";

export interface Conversation {
  /** Stable across reconnects: derived from both persistent profile ids. */
  id: string;
  /** Remote persistent profile id. */
  peerId: string;
  nick: string;
  avatar: string;
  /** Room code the conversation was last seen in (metadata, not identity). */
  room: string;
  createdAt: number;
  updatedAt: number;
  lastMessageAt: number;
  lastPreview: string;
  unread: number;
  draft: string;
  /** When it was pinned to the top of the list; absent when it is not (0.12). */
  pinnedAt?: number;
  /** Disappearing-message timer for new messages, in ms; 0 or absent = off (0.5). */
  disappearAfter?: number;
  /** Version of the timer setting (see the `timer` notice on messages). */
  timerVersion?: number;
  /** Profile id of whoever made the current timer setting. */
  timerBy?: string;
}

export interface MessageRecord {
  proof?: { key: string; signature: string };
  id: string;
  conversationId: string;
  direction: "out" | "in";
  senderId: string;
  /** Sender-assigned per-conversation sequence (ordering within a sender). */
  seq: number;
  /** Local send/receive time. No global wall-clock ordering is promised. */
  ts: number;
  text: string;
  state: MessageState;
  error?: string;
  ackedAt?: number;
  /** Group relay sequence assigned by the host. */
  relaySeq?: number;
  /** Group author (same as senderId for direct messages). */
  authorId?: string;
  /** Per-recipient delivery for group messages. */
  receipts?: Record<string, "pending" | "delivered">;
  /** Host-generated membership/lifecycle event. */
  system?: boolean;
  /** A sticker message (text is empty). */
  sticker?: Sticker;
  /** Link preview card from the sender (0.5). */
  link?: LinkCard;
  /** Formatting for `text`, as it was received or written (rich.ts). */
  rich?: string;
  /** Disappearing message: lifetime after delivery, in ms (0.5). */
  ttl?: number;
  /** Local time it is deleted; set at delivery. Indexed (schema v6). */
  expiresAt?: number;
  /**
   * The message disappeared: only id, order and state are kept so a resend
   * of the same id is not shown again. Never displayed or exported.
   */
  expired?: boolean;
  /** Timer notice: the chat's timer was set to this (0 = off). */
  timer?: number;
  timerVersion?: number;
  /** A game or poll step (0.12, app-message.ts). */
  app?: AppPayload;
}

/** A custom sticker the person made from a photo (0.5). */
export interface CustomSticker {
  id: string;
  /** PNG/JPEG/WebP data URL, at most STICKER_DATA_MAX characters. */
  data: string;
  createdAt: number;
}

export interface GroupMember {
  profileId: string;
  nick: string;
  avatar: string;
  /** They left the group: nobody waits for them any more. */
  left?: boolean;
}

export type GroupState = "active" | "unavailable" | "ended" | "left";

export interface GroupRecord {
  id: string;
  room: string;
  name: string;
  /** Who made the group. Nothing depends on them being here. */
  hostId: string;
  /** Membership as it was when the group was made, minus those who have left. */
  members: GroupMember[];
  createdAt: number;
  /** Counter every member moves forward past what they have seen; it orders a person's own messages. */
  relaySeq: number;
  /** A picture for the group: a small image or an emoji, as for a person. */
  photo?: string;
  /** What the group is about, in a few lines. */
  about?: string;
  /** When, and by whom, the name, photo and description were last set; the later change wins. */
  infoAt?: number;
  infoBy?: string;
  state: GroupState;
  lastMessageAt: number;
  lastPreview: string;
  unread: number;
  draft: string;
  /** When it was pinned to the top of the list; absent when it is not (0.12). */
  pinnedAt?: number;
}

export interface StatusRecord {
  /** Unique post id (also the chunk transfer id). */
  id: string;
  /** Author profile id: one active status per peer. */
  authorId: string;
  authorNick: string;
  authorAvatar: string;
  room: string;
  caption: string;
  mime: "image/jpeg" | "image/png";
  width: number;
  height: number;
  size: number;
  sha256: string;
  blob: Blob;
  /** Server-relative publish/expiry times. */
  publishedAt: number;
  expiresAt: number;
  /** Local receipt time (diagnostics only). */
  receivedAt: number;
}

export type FileTransferState =
  | "offering" // sender: offer sent, waiting for consent
  | "waiting" // receiver: offer shown, waiting for user decision
  | "sending"
  | "receiving"
  | "complete"
  | "declined"
  | "cancelled"
  | "interrupted"
  | "failed";

export interface FileRecord {
  /** Transfer id (also the file-offer frame id). */
  id: string;
  conversationId: string;
  direction: "out" | "in";
  name: string;
  size: number;
  type: string;
  sha256: string;
  chunkSize: number;
  totalChunks: number;
  state: FileTransferState;
  /** Bytes transferred so far (for progress UI). */
  progress: number;
  error?: string;
  blob?: Blob;
  /** Read back from storage, where the bytes are sealed: ask `fileBlob` for them. */
  saved?: boolean;
  /** The bytes are in private disk storage instead of `blob` (large files). */
  onDisk?: boolean;
  createdAt: number;
  updatedAt: number;
  /** Group author (absent for direct transfers). */
  authorId?: string;
  /** Per-recipient consent/completion for group transfers. */
  groupRecipients?: Record<
    string,
    "pending" | "accepted" | "declined" | "complete" | "failed"
  >;
  /** Disappearing file: lifetime after it completes, in ms (0.5). */
  ttl?: number;
  /** Local time it is deleted. Indexed (schema v6). */
  expiresAt?: number;
}

export interface FileMetadata extends Omit<FileRecord, "blob" | "saved"> {
  /** True when the bytes are present locally. Metadata may outlive a blob. */
  stored: boolean;
}

export interface ExportData {
  app: "lanchat";
  version: 1;
  exportedAt: number;
  scope: { type: "all" } | { type: "chat"; conversationId: string };
  conversations: Conversation[];
  groups: GroupRecord[];
  messages: MessageRecord[];
  /** Metadata only — never file bytes, never statuses. Disappearing messages and files are left out. */
  files: FileMetadata[];
}

/** Records to merge from another device or an export file. */
export interface HistoryImport {
  conversations: Conversation[];
  groups: GroupRecord[];
  messages: MessageRecord[];
  /** Metadata only: imported files never carry bytes. */
  files: FileRecord[];
  stickers: CustomSticker[];
}

export interface ImportResult {
  conversations: number;
  groups: number;
  messages: number;
  files: number;
  stickers: number;
  /** Records that already existed and were left alone. */
  skipped: number;
}

/** What one expiry sweep removed. */
export interface ExpiryResult {
  /** Messages turned into tombstones. */
  messages: MessageRecord[];
  /** Deleted file ids. */
  files: { id: string; conversationId: string }[];
}

export interface ChatStorage {
  getConversation(id: string): Promise<Conversation | undefined>;
  listConversations(): Promise<Conversation[]>;
  putConversation(conversation: Conversation): Promise<void>;
  patchConversation(id: string, patch: Partial<Conversation>): Promise<void>;
  /** Atomic message + conversation write: outgoing record before send. */
  saveOutgoing(message: MessageRecord, conversation: Conversation): Promise<void>;
  /** Atomic message + conversation write: receiver persists before ack. */
  saveIncoming(message: MessageRecord, conversation: Conversation): Promise<void>;
  /** Atomic group message + group write (receiver persists before ack). */
  saveGroupMessage(message: MessageRecord, group: GroupRecord): Promise<void>;
  getMessage(id: string): Promise<MessageRecord | undefined>;
  listMessages(conversationId: string): Promise<MessageRecord[]>;
  patchMessage(id: string, patch: Partial<MessageRecord>): Promise<void>;
  /** Remove one message (cancelling a queued one). Missing ids are ignored. */
  deleteMessage(id: string): Promise<void>;
  listStickers(): Promise<CustomSticker[]>;
  putSticker(sticker: CustomSticker): Promise<void>;
  deleteSticker(id: string): Promise<void>;
  putFile(file: FileRecord): Promise<void>;
  /** File records come back without their bytes, with `saved` set when there are any. */
  getFile(id: string): Promise<FileRecord | undefined>;
  fileBlob(id: string): Promise<Blob | undefined>;
  listFiles(conversationId: string): Promise<FileRecord[]>;
  /** Every chat's files, for the Files list. */
  listAllFiles(): Promise<FileRecord[]>;
  patchFile(id: string, patch: Partial<FileRecord>): Promise<void>;
  deleteFile(id: string): Promise<void>;
  getGroup(id: string): Promise<GroupRecord | undefined>;
  listGroups(): Promise<GroupRecord[]>;
  putGroup(group: GroupRecord): Promise<void>;
  patchGroup(id: string, patch: Partial<GroupRecord>): Promise<void>;
  deleteGroup(id: string): Promise<void>;
  getStatus(authorId: string): Promise<StatusRecord | undefined>;
  listStatuses(): Promise<StatusRecord[]>;
  putStatus(status: StatusRecord): Promise<void>;
  deleteStatus(authorId: string): Promise<void>;
  clearConversation(id: string): Promise<void>;
  clearAll(): Promise<void>;
  /**
   * Remove what is due at `now`: messages become tombstones, files are
   * deleted. A file still being transferred is checked again a minute later.
   */
  expire(now: number): Promise<ExpiryResult>;
  /** Earliest pending expiry time, if any. */
  nextExpiry(): Promise<number | undefined>;
  /**
   * Merge a validated history in one transaction (0.5 phase 8). Records
   * whose id already exists are left alone; at most `stickerLimit` custom
   * stickers are kept in all.
   */
  importHistory(data: HistoryImport, stickerLimit: number): Promise<ImportResult>;
  exportData(scope?: { type: "all" } | { type: "chat"; conversationId: string }): Promise<ExportData>;
}