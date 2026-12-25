// Payload protocol carried over WebRTC DataChannels (plan §8/§9).
//
// Signaling never sees these frames. Every envelope is versioned and binds
// the room session, conversation, sender profile and message/transfer id.
// Text is plain text; file bytes use a binary chunk frame with a JSON header.

import { parseApp, type AppPayload } from "./app-message.ts";
import { safeAvatar } from "./profile.ts";

export const PAYLOAD_VERSION = 1;
/** Text in one frame: a piece of a longer message, or a short message whole. */
export const MAX_TEXT_BYTES = 32 * 1024;
/**
 * The longest message, whole. Nobody is told a number: it is far past what is typed or pasted,
 * and a message beyond it is refused quietly when sending.
 */
export const MAX_MESSAGE_BYTES = 1024 * 1024;
/** Most pieces one message may arrive in (a megabyte in pieces of at least a few hundred bytes). */
export const MAX_PIECES = 4096;
/** Most people in one group, the maker included. Checked when a group is made, not shown. */
export const GROUP_MEMBERS_MAX = 100;
/** Most messages of one group a member lists, and sends, when catching another up. */
export const GROUP_HAVE_MAX = 500;
/**
 * Highest counter value a group frame may carry (its position and its author's own count). A real group
 * would need a billion messages to get here; a frame past it is someone trying to push everyone's counter
 * out of the safe range, after which nobody's next message would be accepted.
 */
export const GROUP_SEQ_MAX = 1_000_000_000;
/** Longest group description, in characters. */
export const GROUP_ABOUT_MAX = 500;
/** Formatting markup that may ride along with a message's text. */
export const MAX_RICH_BYTES = 16 * 1024;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const CHUNK_BYTES = 16 * 1024;
export const OFFER_TTL_MS = 60_000;
export const FILE_NAME_MAX = 120;
export const FILE_TYPE_FALLBACK = "application/octet-stream";
export const STATUS_MAX_BYTES = 1024 * 1024;
export const STATUS_CAPTION_MAX = 120;
export const STATUS_MAX_PIXELS = 20_000_000;
export const STATUS_TTL_MS = 24 * 60 * 60 * 1000;
/** Tolerance for clock skew between room peers (server-relative time). */
export const STATUS_CLOCK_SKEW_MS = 5 * 60 * 1000;

export interface EnvelopeBase {
  v: number;
  kind: string;
  /** Room code: binds payloads to the signaling session. */
  room: string;
  /** Sender's persistent profile id (never the server's session id). */
  sender: string;
  /** Message id, or transfer id for file frames. */
  id: string;
  ts: number;
  conversationId: string;
}

export interface HelloFrame {
  v: number;
  kind: "hello";
  room: string;
  sender: string;
  id: string;
  ts: number;
  conversationId: "";
  nick: string;
  avatar: string;
}

/**
 * A sticker in a message. Built-in stickers travel by reference (`pack` and
 * `id` name artwork bundled in the app). Custom stickers (`pack: "custom"`)
 * carry their image as a small PNG/JPEG/WebP data URL.
 */
export interface Sticker {
  pack: string;
  id: string;
  data?: string;
}

/** Longest custom-sticker data URL, in characters (about 35 KiB of image). */
export const STICKER_DATA_MAX = 48_000;
export const CUSTOM_STICKER_PACK = "custom";
const STICKER_DATA_PATTERN = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export function validStickerData(data: unknown): data is string {
  return typeof data === "string" && data.length <= STICKER_DATA_MAX && STICKER_DATA_PATTERN.test(data);
}

/** Shape check for an untrusted sticker; returns a clean copy or null. */
export function parseSticker(value: unknown): Sticker | null {
  if (!isObj(value)) return null;
  const { pack, id, data } = value;
  if (typeof pack !== "string" || !/^[a-z0-9-]{1,32}$/.test(pack)) return null;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
  if (pack === CUSTOM_STICKER_PACK) {
    if (!validStickerData(data)) return null;
    return { pack, id, data };
  }
  if (data !== undefined) return null;
  return { pack, id };
}

/**
 * A link preview card attached by the sender (0.5). Receivers draw it from
 * these fields alone and never contact the site. `image` is a small
 * PNG/JPEG/WebP data URL made on the sender's device. A card with only
 * `url` and `site` is the plain card used when no preview was available.
 */
export interface LinkCard {
  url: string;
  title?: string;
  description?: string;
  site?: string;
  image?: string;
}

export const LINK_URL_MAX = 2048;
export const LINK_TITLE_MAX = 200;
export const LINK_DESCRIPTION_MAX = 300;
export const LINK_SITE_MAX = 80;
/** Longest card picture data URL, in characters (same budget as stickers). */
export const LINK_IMAGE_MAX = STICKER_DATA_MAX;

/**
 * Disappearing-message timers for direct chats (0.5), in milliseconds:
 * 5 minutes, 1 hour, 24 hours, 7 days. 0 means off.
 */
export const DISAPPEAR_CHOICES = [300_000, 3_600_000, 86_400_000, 604_800_000] as const;

export function validTtl(value: unknown): value is number {
  return typeof value === "number" && (DISAPPEAR_CHOICES as readonly number[]).includes(value);
}

/** Short label for a timer setting. */
export function disappearLabel(ms: number): string {
  switch (ms) {
    case 300_000:
      return "5 minutes";
    case 3_600_000:
      return "1 hour";
    case 86_400_000:
      return "24 hours";
    case 604_800_000:
      return "7 days";
    default:
      return "off";
  }
}

/** A timer setting: off (0) or one of the choices. */
export function validTimer(value: unknown): value is number {
  return value === 0 || validTtl(value);
}

const TIMER_VERSION_MAX = 1_000_000_000;

function optionalText(value: unknown, max: number): string | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text.length === 0 || [...text].length > max) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(text)) return null;
  return text;
}

/** Shape check for an untrusted link card; returns a clean copy or null. */
export function parseLinkCard(value: unknown): LinkCard | null {
  if (!isObj(value)) return null;
  const { url, title, description, site, image } = value;
  if (typeof url !== "string" || url.length === 0 || url.length > LINK_URL_MAX) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const card: LinkCard = { url: parsed.href };
  const fields = [
    ["title", optionalText(title, LINK_TITLE_MAX)],
    ["description", optionalText(description, LINK_DESCRIPTION_MAX)],
    ["site", optionalText(site, LINK_SITE_MAX)],
  ] as const;
  for (const [key, text] of fields) {
    if (text === null) return null;
    if (text !== undefined) card[key] = text;
  }
  if (image !== undefined) {
    if (typeof image !== "string" || image.length > LINK_IMAGE_MAX || !STICKER_DATA_PATTERN.test(image)) return null;
    card.image = image;
  }
  return card;
}

export interface MessageFrame extends EnvelopeBase {
  kind: "msg";
  proof?: { key: string; signature: string };
  seq: number;
  text: string;
  sticker?: Sticker;
  link?: LinkCard;
  /** Formatting for `text` (rich.ts). Optional: older apps show the text. */
  rich?: string;
  /** A long message goes in pieces: this is piece `i` of `n`, and `text` is only its part (pieces.ts). */
  part?: { i: number; n: number };
  /** Disappearing message: deleted this long after delivery (0.5). */
  ttl?: number;
  /**
   * Timer notice: the sender set the chat's timer to this value (0 = off).
   * Text is empty and the frame carries no sticker, link or ttl.
   */
  timer?: number;
  /** Version of the timer setting; the higher one wins, ties by sender id. */
  timerVersion?: number;
  /** A game or poll (app-message.ts). Optional: older apps show the text. */
  app?: AppPayload;
}

export interface AckFrame extends EnvelopeBase {
  kind: "ack";
  ackId: string;
}

export interface TypingFrame extends EnvelopeBase {
  kind: "typing";
  typing: boolean;
}

export interface FileOfferFrame extends EnvelopeBase {
  kind: "file-offer";
  name: string;
  size: number;
  fileType: string;
  chunkSize: number;
  totalChunks: number;
  /** Disappearing file: deleted this long after it completes (0.5). */
  ttl?: number;
}

export const MAX_BATCH_FILES = 100;

export interface BatchFile {
  /** The transfer id the file's own offer will carry. */
  id: string;
  name: string;
  size: number;
  fileType: string;
}

/** Several files put to the receiver as one question. */
export interface FileBatchFrame extends EnvelopeBase {
  kind: "file-batch";
  files: BatchFile[];
}

export interface FileBatchReplyFrame extends EnvelopeBase {
  kind: "file-batch-reply";
  accepted: string[];
  refused: { id: string; reason: string }[];
}

/** Receiver → sender: this many bytes have been taken. Paces the sender. */
export interface FileProgressFrame extends EnvelopeBase {
  kind: "file-progress";
  received: number;
}

export interface FileAcceptFrame extends EnvelopeBase {
  kind: "file-accept";
}

export interface FileDeclineFrame extends EnvelopeBase {
  kind: "file-decline";
  reason: string;
}

export interface FileCancelFrame extends EnvelopeBase {
  kind: "file-cancel";
  reason: string;
}

export interface FileEndFrame extends EnvelopeBase {
  kind: "file-end";
  totalBytes: number;
  totalChunks: number;
  sha256: string;
}

export interface FileCompleteFrame extends EnvelopeBase {
  kind: "file-complete";
  ok: boolean;
  error: string;
}

export interface GroupMemberWire {
  profileId: string;
  nick: string;
  avatar: string;
}

interface GroupFrameBase extends EnvelopeBase {
  /** Profile id of the peer that put this frame on the channel. */
  via: string;
}

export interface GroupInviteFrame extends GroupFrameBase {
  kind: "group-invite";
  name: string;
  hostId: string;
  members: GroupMemberWire[];
  createdAt: number;
  /** The group's picture, description and when they were set; see GroupInfoFrame. */
  photo?: string;
  about?: string;
  infoAt?: number;
  infoBy?: string;
}

/** A member changed the group's name, picture or description. The later change wins. */
export interface GroupInfoFrame extends GroupFrameBase {
  kind: "group-info";
  name: string;
  /** Empty when there is no picture. */
  photo: string;
  /** Empty when there is no description. */
  about: string;
  infoAt: number;
  infoBy: string;
}

export interface GroupMessageFrame extends GroupFrameBase {
  kind: "group-msg";
  proof?: { key: string; signature: string };
  seq: number;
  relaySeq: number;
  text: string;
  sticker?: Sticker;
  link?: LinkCard;
  rich?: string;
  part?: { i: number; n: number };
  app?: AppPayload;
}

export interface GroupAckFrame extends GroupFrameBase {
  kind: "group-ack";
  ackId: string;
  recipientId: string;
  relaySeq: number;
}

export interface GroupTypingFrame extends GroupFrameBase {
  kind: "group-typing";
  typing: boolean;
}

export interface GroupSystemFrame extends GroupFrameBase {
  kind: "group-system";
  relaySeq: number;
  event: "created" | "member-left" | "group-ended";
  subjectId: string;
  text: string;
}

/**
 * What a member holds of a group, said when two members connect: the ids of its latest messages
 * and who it knows has left. The other member sends back what is missing.
 */
export interface GroupHaveFrame extends GroupFrameBase {
  kind: "group-have";
  have: string[];
  left: string[];
}

export interface GroupFileOfferFrame extends GroupFrameBase {
  kind: "group-file-offer";
  authorId: string;
  name: string;
  size: number;
  fileType: string;
  sha256: string;
  chunkSize: number;
  totalChunks: number;
}

export interface GroupFileAcceptFrame extends GroupFrameBase {
  kind: "group-file-accept";
  authorId: string;
  recipientId: string;
}

export interface GroupFileDeclineFrame extends GroupFrameBase {
  kind: "group-file-decline";
  authorId: string;
  recipientId: string;
  reason: string;
}

export interface GroupFileCancelFrame extends GroupFrameBase {
  kind: "group-file-cancel";
  authorId: string;
  recipientId: string;
  reason: string;
}

export interface GroupFileEndFrame extends GroupFrameBase {
  kind: "group-file-end";
  authorId: string;
  totalBytes: number;
  totalChunks: number;
  sha256: string;
}

export interface GroupFileCompleteFrame extends GroupFrameBase {
  kind: "group-file-complete";
  authorId: string;
  recipientId: string;
  ok: boolean;
  error: string;
}

/**
 * Host → member author: pause (true) or resume (false) the chunk stream
 * while an accepted recipient's relay queue drains.
 */
export interface GroupFileFlowFrame extends GroupFrameBase {
  kind: "group-file-flow";
  authorId: string;
  paused: boolean;
}

export type GroupFrame =
  | GroupInviteFrame
  | GroupMessageFrame
  | GroupAckFrame
  | GroupTypingFrame
  | GroupSystemFrame
  | GroupHaveFrame
  | GroupInfoFrame
  | GroupFileOfferFrame
  | GroupFileAcceptFrame
  | GroupFileDeclineFrame
  | GroupFileCancelFrame
  | GroupFileEndFrame
  | GroupFileCompleteFrame
  | GroupFileFlowFrame;

export interface StatusOfferFrame extends EnvelopeBase {
  kind: "status-offer";
  via: string;
  authorId: string;
  authorNick: string;
  authorAvatar: string;
  caption: string;
  mime: "image/jpeg" | "image/png";
  width: number;
  height: number;
  size: number;
  chunkSize: number;
  totalChunks: number;
  sha256: string;
  publishedAt: number;
  expiresAt: number;
}

export interface StatusEndFrame extends EnvelopeBase {
  kind: "status-end";
  via: string;
  authorId: string;
  sha256: string;
  totalBytes: number;
  totalChunks: number;
}

export interface StatusRequestFrame extends EnvelopeBase {
  kind: "status-request";
  via: string;
}

export type StatusFrame = StatusOfferFrame | StatusEndFrame | StatusRequestFrame;

/** Longest room announcement, in characters (code points). */
export const ANNOUNCEMENT_MAX = 500;

/**
 * The room owner's pinned announcement. An empty text clears it. Receivers
 * accept it only from the current owner's profile (room-announce.ts).
 */
export interface RoomAnnounceFrame extends EnvelopeBase {
  kind: "room-announce";
  conversationId: "";
  text: string;
  postedAt: number;
}

export type Envelope =
  | MessageFrame
  | AckFrame
  | TypingFrame
  | FileOfferFrame
  | FileAcceptFrame
  | FileDeclineFrame
  | FileCancelFrame
  | FileEndFrame
  | FileCompleteFrame
  | FileProgressFrame
  | FileBatchFrame
  | FileBatchReplyFrame
  | GroupFrame
  | StatusFrame
  | RoomAnnounceFrame;

export type Frame = HelloFrame | Envelope;

export function conversationIdFor(a: string, b: string): string {
  return `dm:${[a, b].sort().join("|")}`;
}

export function textBytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Size only: what the markup may contain is enforced when it is shown (rich.ts). */
export function validRich(rich: unknown): rich is string {
  return typeof rich === "string" && rich.length > 0 && textBytes(rich) <= MAX_RICH_BYTES;
}

export function validText(text: unknown): text is string {
  return typeof text === "string" && textBytes(text) <= MAX_TEXT_BYTES;
}

/** A whole message, as written and stored. */
export function validMessageText(text: unknown): text is string {
  return typeof text === "string" && textBytes(text) <= MAX_MESSAGE_BYTES;
}

/** A group's picture, description and when they were set, if what is there is sound. */
function groupInfoFields(o: Record<string, unknown>): { photo?: string; about?: string; infoAt?: number; infoBy?: string } | null {
  if (typeof o.infoAt !== "number" || !Number.isSafeInteger(o.infoAt) || o.infoAt < 0) return null;
  if (typeof o.infoBy !== "string" || o.infoBy.length === 0 || o.infoBy.length > 64) return null;
  const out: { photo?: string; about?: string; infoAt: number; infoBy: string } = { infoAt: o.infoAt, infoBy: o.infoBy };
  if (o.photo !== undefined && o.photo !== "") {
    if (!safeAvatar(o.photo)) return null;
    out.photo = o.photo;
  }
  if (o.about !== undefined && o.about !== "") {
    if (typeof o.about !== "string" || o.about.length > GROUP_ABOUT_MAX) return null;
    out.about = o.about;
  }
  return out;
}

/** Which piece of how many; null when it is not a sensible one. */
function optionalPart(o: Record<string, unknown>): { i: number; n: number } | undefined | null {
  if (o.part === undefined) return undefined;
  const p = o.part;
  if (!isObj(p) || !Number.isSafeInteger(p.i) || !Number.isSafeInteger(p.n)) return null;
  const { i, n } = p as { i: number; n: number };
  return n >= 2 && n <= MAX_PIECES && i >= 0 && i < n ? { i, n } : null;
}

/** Strips paths/control chars/HTML-significant noise; never trust extension. */
export function sanitizeFileName(name: unknown): string {
  let n = typeof name === "string" ? name : "";
  n = n.split(/[\\/]/).pop() ?? "";
  n = n.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
  if (n.length === 0 || n === "." || n === "..") n = "file";
  if ([...n].length > FILE_NAME_MAX) {
    const chars = [...n];
    const ext = n.includes(".") ? `.${n.split(".").pop()}` : "";
    const keep = Math.max(1, FILE_NAME_MAX - [...ext].length);
    n = chars.slice(0, keep).join("") + ext;
  }
  return n;
}

export function safeFileType(type: unknown): string {
  if (typeof type !== "string") return FILE_TYPE_FALLBACK;
  const t = type.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/.test(t)
    ? t
    : FILE_TYPE_FALLBACK;
}

export function validSha256(hash: unknown): hash is string {
  return typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash);
}

export function expectedChunks(size: number, chunkSize: number): number {
  return size === 0 ? 0 : Math.ceil(size / chunkSize);
}

export function validOfferShape(
  frame: { size: number; chunkSize: number; totalChunks: number },
  /** Group files keep this cap; direct files are limited by the receiver. */
  maxBytes = MAX_FILE_BYTES,
): boolean {
  if (!Number.isSafeInteger(frame.size) || frame.size < 0 || frame.size > maxBytes) return false;
  if (!Number.isSafeInteger(frame.chunkSize) || frame.chunkSize <= 0 || frame.chunkSize > CHUNK_BYTES) {
    return false;
  }
  return frame.totalChunks === expectedChunks(frame.size, frame.chunkSize);
}

export function encodeFrame(frame: Frame): string {
  return JSON.stringify(frame);
}

function isObj(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

const shortText = (value: unknown, max: number): boolean =>
  typeof value === "string" && value.length > 0 && value.length <= max;

function baseValid(o: Record<string, unknown>): boolean {
  return (
    o.v === PAYLOAD_VERSION &&
    typeof o.kind === "string" &&
    typeof o.room === "string" &&
    typeof o.sender === "string" &&
    o.sender.length > 0 &&
    typeof o.id === "string" &&
    o.id.length > 0 &&
    typeof o.ts === "number" &&
    Number.isFinite(o.ts) &&
    typeof o.conversationId === "string"
  );
}

/** undefined: no sticker; null: a sticker that fails validation. */
function optionalSticker(o: Record<string, unknown>): Sticker | undefined | null {
  if (o.sticker === undefined) return undefined;
  return parseSticker(o.sticker);
}

/** A bad `app` field costs the field, not the message. */
function cleanApp(frame: { app?: unknown; ttl?: number }, plain: boolean): void {
  if (frame.app === undefined) return;
  const app = plain ? parseApp(frame.app) : null;
  if (app) {
    frame.app = app;
    delete frame.ttl;
  } else delete frame.app;
}

/** undefined: no card; null: a card that fails validation. */
function optionalLink(o: Record<string, unknown>): LinkCard | undefined | null {
  if (o.link === undefined) return undefined;
  return parseLinkCard(o.link);
}

/** Parse + validate an untrusted DataChannel text frame. */
export function decodeFrame(data: string): Frame | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isObj(parsed) || !baseValid(parsed)) return null;
  const o = parsed;
  switch (o.kind) {
    case "hello":
      if (o.conversationId !== "") return null;
      if (typeof o.nick !== "string" || o.nick.trim().length === 0 || o.nick.length > 64) return null;
      return {
        v: 1,
        kind: "hello",
        room: o.room as string,
        sender: o.sender as string,
        id: o.id as string,
        ts: o.ts as number,
        conversationId: "",
        nick: (o.nick as string).trim(),
        avatar: typeof o.avatar === "string" && o.avatar.length <= 48_000 ? o.avatar : "",
      };
    case "msg": {
      if (typeof o.seq !== "number" || !Number.isSafeInteger(o.seq) || o.seq < 0) return null;
      if (!validText(o.text)) return null;
      const sticker = optionalSticker(o);
      if (sticker === null) return null;
      const link = optionalLink(o);
      if (link === null) return null;
      if (o.ttl !== undefined && !validTtl(o.ttl)) return null;
      const notice = o.timer !== undefined;
      if (notice) {
        if (!validTimer(o.timer)) return null;
        const version = o.timerVersion;
        if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1 || version > TIMER_VERSION_MAX) {
          return null;
        }
        if (o.text !== "" || sticker || link || o.ttl !== undefined) return null;
      } else if (o.timerVersion !== undefined) return null;
      const part = optionalPart(o);
      if (part === null) return null;
      if (part && (sticker || notice)) return null;
      const frame = { ...o } as unknown as MessageFrame;
      if (part) frame.part = part;
      if (sticker) frame.sticker = sticker;
      else delete frame.sticker;
      if (link) frame.link = link;
      else delete frame.link;
      // Bad formatting costs the formatting, not the message.
      if (frame.rich !== undefined && (!validRich(frame.rich) || sticker || notice)) delete frame.rich;
      cleanApp(frame, !sticker && !notice && !part);
      return frame;
    }
    case "ack":
      if (typeof o.ackId !== "string" || o.ackId.length === 0) return null;
      return o as unknown as AckFrame;
    case "typing":
      return { ...(o as unknown as TypingFrame), typing: o.typing === true };
    case "file-offer": {
      if (typeof o.name !== "string" || typeof o.fileType !== "string") return null;
      const offer = o as unknown as FileOfferFrame;
      if (!validOfferShape(offer, Number.MAX_SAFE_INTEGER)) return null;
      if (offer.ttl !== undefined && !validTtl(offer.ttl)) return null;
      return { ...offer, name: sanitizeFileName(offer.name), fileType: safeFileType(offer.fileType) };
    }
    case "file-accept":
    case "file-decline":
    case "file-cancel":
      return o as unknown as Envelope;
    case "file-end":
      if (!validSha256(o.sha256)) return null;
      if (!Number.isSafeInteger(o.totalBytes) || (o.totalBytes as number) < 0) return null;
      if (!Number.isSafeInteger(o.totalChunks) || (o.totalChunks as number) < 0) return null;
      return o as unknown as FileEndFrame;
    case "file-complete":
      return o as unknown as FileCompleteFrame;
    case "file-batch": {
      if (!Array.isArray(o.files) || o.files.length < 1 || o.files.length > MAX_BATCH_FILES) return null;
      const ids = new Set<string>();
      for (const file of o.files as unknown[]) {
        if (!isObj(file) || !shortText(file.id, 64) || ids.has(file.id as string)) return null;
        if (typeof file.name !== "string" || file.name.length > 1024) return null;
        if (typeof file.fileType !== "string" || file.fileType.length > 256) return null;
        if (!Number.isSafeInteger(file.size) || (file.size as number) < 0) return null;
        ids.add(file.id as string);
      }
      return o as unknown as FileBatchFrame;
    }
    case "file-batch-reply": {
      const { accepted, refused } = o;
      if (!Array.isArray(accepted) || accepted.length > MAX_BATCH_FILES) return null;
      if (!accepted.every((id) => shortText(id, 64))) return null;
      if (!Array.isArray(refused) || refused.length > MAX_BATCH_FILES) return null;
      if (!(refused as unknown[]).every((r) => isObj(r) && shortText(r.id, 64) && shortText(r.reason, 200))) return null;
      return o as unknown as FileBatchReplyFrame;
    }
    case "file-progress":
      if (!Number.isSafeInteger(o.received) || (o.received as number) < 0) return null;
      return o as unknown as FileProgressFrame;
    case "group-invite": {
      if (typeof o.via !== "string" || o.via.length === 0) return null;
      if (typeof o.name !== "string" || o.name.length === 0 || o.name.length > 64) return null;
      if (typeof o.hostId !== "string" || o.hostId.length === 0) return null;
      if (!Array.isArray(o.members) || o.members.length < 2 || o.members.length > GROUP_MEMBERS_MAX) return null;
      const members: GroupMemberWire[] = [];
      for (const raw of o.members) {
        if (!isObj(raw)) return null;
        if (typeof raw.profileId !== "string" || raw.profileId.length === 0) return null;
        if (typeof raw.nick !== "string" || raw.nick.trim().length === 0 || raw.nick.length > 64) return null;
        members.push({
          profileId: raw.profileId,
          nick: raw.nick.trim(),
          avatar: typeof raw.avatar === "string" && raw.avatar.length <= 48_000 ? raw.avatar : "",
        });
      }
      if (typeof o.createdAt !== "number" || !Number.isFinite(o.createdAt)) return null;
      // The picture and description are extras: bad ones are left off, not a reason to refuse the group.
      const info = groupInfoFields(o);
      const invite = { ...(o as unknown as GroupInviteFrame), members } as GroupInviteFrame;
      delete invite.photo;
      delete invite.about;
      delete invite.infoAt;
      delete invite.infoBy;
      return info ? { ...invite, ...info } : invite;
    }
    case "group-info": {
      if (typeof o.via !== "string" || o.via.length === 0) return null;
      if (typeof o.name !== "string" || o.name.trim().length === 0 || o.name.length > 64) return null;
      const info = groupInfoFields(o);
      if (!info || info.infoAt === undefined || info.infoBy === undefined) return null;
      return {
        ...(o as unknown as GroupInfoFrame),
        name: o.name.trim(),
        photo: info.photo ?? "",
        about: info.about ?? "",
        infoAt: info.infoAt,
        infoBy: info.infoBy,
      };
    }
    case "group-msg":
      if (typeof o.via !== "string" || o.via.length === 0) return null;
      if (typeof o.seq !== "number" || !Number.isSafeInteger(o.seq) || o.seq < 0 || o.seq > GROUP_SEQ_MAX) return null;
      if (typeof o.relaySeq !== "number" || !Number.isSafeInteger(o.relaySeq) || o.relaySeq < 0 || o.relaySeq > GROUP_SEQ_MAX) return null;
      if (!validText(o.text)) return null;
      {
        const sticker = optionalSticker(o);
        if (sticker === null) return null;
        const link = optionalLink(o);
        if (link === null) return null;
        const part = optionalPart(o);
        if (part === null || (part && sticker)) return null;
        const frame = { ...o } as unknown as GroupMessageFrame;
        if (part) frame.part = part;
        if (sticker) frame.sticker = sticker;
        else delete frame.sticker;
        if (link) frame.link = link;
        else delete frame.link;
        if (frame.rich !== undefined && (!validRich(frame.rich) || sticker)) delete frame.rich;
        cleanApp(frame, !sticker && !part);
        return frame;
      }
    case "group-ack":
      if (typeof o.via !== "string" || o.via.length === 0) return null;
      if (typeof o.ackId !== "string" || typeof o.recipientId !== "string") return null;
      if (typeof o.relaySeq !== "number" || !Number.isSafeInteger(o.relaySeq) || o.relaySeq < 0 || o.relaySeq > GROUP_SEQ_MAX) return null;
      return o as unknown as GroupAckFrame;
    case "group-typing":
      if (typeof o.via !== "string" || o.via.length === 0) return null;
      return { ...(o as unknown as GroupTypingFrame), typing: o.typing === true };
    case "group-system":
      if (typeof o.via !== "string" || o.via.length === 0) return null;
      if (o.event !== "created" && o.event !== "member-left" && o.event !== "group-ended") return null;
      if (typeof o.subjectId !== "string" || typeof o.text !== "string") return null;
      if (typeof o.relaySeq !== "number" || !Number.isSafeInteger(o.relaySeq) || o.relaySeq < 0 || o.relaySeq > GROUP_SEQ_MAX) return null;
      return o as unknown as GroupSystemFrame;
    case "group-have": {
      if (typeof o.via !== "string" || o.via.length === 0) return null;
      const ids = (value: unknown, max: number): string[] | null =>
        Array.isArray(value) && value.length <= max && value.every((v) => typeof v === "string" && v.length > 0 && v.length <= 64)
          ? (value as string[])
          : null;
      const have = ids(o.have, GROUP_HAVE_MAX);
      const left = ids(o.left, GROUP_MEMBERS_MAX);
      if (!have || !left) return null;
      return { ...(o as unknown as GroupHaveFrame), have, left };
    }
    case "group-file-offer": {
      if (typeof o.via !== "string" || o.via.length === 0) return null;
      if (typeof o.authorId !== "string" || typeof o.name !== "string" || typeof o.fileType !== "string") {
        return null;
      }
      if (!validSha256(o.sha256)) return null;
      const offer = o as unknown as GroupFileOfferFrame;
      if (!validOfferShape(offer)) return null;
      return { ...offer, name: sanitizeFileName(offer.name), fileType: safeFileType(offer.fileType) };
    }
    case "group-file-accept":
    case "group-file-decline":
    case "group-file-cancel":
      if (typeof o.via !== "string" || o.via.length === 0) return null;
      if (typeof o.authorId !== "string" || typeof o.recipientId !== "string") return null;
      return o as unknown as Envelope;
    case "group-file-end":
      if (typeof o.via !== "string" || o.via.length === 0) return null;
      if (typeof o.authorId !== "string" || !validSha256(o.sha256)) return null;
      if (!Number.isSafeInteger(o.totalBytes) || (o.totalBytes as number) < 0) return null;
      if (!Number.isSafeInteger(o.totalChunks) || (o.totalChunks as number) < 0) return null;
      return o as unknown as GroupFileEndFrame;
    case "group-file-complete":
      if (typeof o.via !== "string" || o.via.length === 0) return null;
      if (typeof o.authorId !== "string" || typeof o.recipientId !== "string") return null;
      return o as unknown as GroupFileCompleteFrame;
    case "group-file-flow":
      if (typeof o.via !== "string" || o.via.length === 0) return null;
      if (typeof o.authorId !== "string" || typeof o.paused !== "boolean") return null;
      return o as unknown as GroupFileFlowFrame;
    case "status-offer": {
      if (typeof o.via !== "string" || o.via.length === 0) return null;
      if (typeof o.authorId !== "string" || o.authorId.length === 0) return null;
      if (typeof o.authorNick !== "string" || o.authorNick.length > 64) return null;
      if (typeof o.caption !== "string" || [...o.caption].length > STATUS_CAPTION_MAX) return null;
      if (o.mime !== "image/jpeg" && o.mime !== "image/png") return null;
      if (!Number.isSafeInteger(o.width) || (o.width as number) <= 0) return null;
      if (!Number.isSafeInteger(o.height) || (o.height as number) <= 0) return null;
      if ((o.width as number) * (o.height as number) > STATUS_MAX_PIXELS) return null;
      if (!Number.isSafeInteger(o.size) || (o.size as number) <= 0 || (o.size as number) > STATUS_MAX_BYTES) {
        return null;
      }
      if (
        !Number.isSafeInteger(o.chunkSize) ||
        (o.chunkSize as number) <= 0 ||
        (o.chunkSize as number) > CHUNK_BYTES
      ) {
        return null;
      }
      if (!validSha256(o.sha256)) return null;
      if (o.totalChunks !== expectedChunks(o.size as number, o.chunkSize as number)) return null;
      if (typeof o.publishedAt !== "number" || typeof o.expiresAt !== "number") return null;
      return o as unknown as StatusOfferFrame;
    }
    case "status-end":
      if (typeof o.via !== "string" || o.via.length === 0) return null;
      if (typeof o.authorId !== "string" || !validSha256(o.sha256)) return null;
      if (!Number.isSafeInteger(o.totalBytes) || (o.totalBytes as number) < 0) return null;
      if (!Number.isSafeInteger(o.totalChunks) || (o.totalChunks as number) < 0) return null;
      return o as unknown as StatusEndFrame;
    case "status-request":
      if (typeof o.via !== "string" || o.via.length === 0) return null;
      return o as unknown as StatusRequestFrame;
    case "room-announce":
      if (o.conversationId !== "") return null;
      if (typeof o.text !== "string" || [...o.text].length > ANNOUNCEMENT_MAX) return null;
      if (typeof o.postedAt !== "number" || !Number.isFinite(o.postedAt)) return null;
      return {
        v: 1,
        kind: "room-announce",
        room: o.room as string,
        sender: o.sender as string,
        id: o.id as string,
        ts: o.ts as number,
        conversationId: "",
        text: o.text.trim(),
        postedAt: o.postedAt,
      };
    default:
      return null;
  }
}

// ---- Binary chunk framing -------------------------------------------------
// [magic "LC1"][type=1][uint32 BE header length][JSON header][payload bytes]

const MAGIC = [0x4c, 0x43, 0x31];
const HEADER_MAX = 1024;

export interface ChunkHeader {
  transferId: string;
  conversationId: string;
  index: number;
}

export interface DecodedChunk {
  header: ChunkHeader;
  payload: Uint8Array;
}

export function encodeChunk(header: ChunkHeader, payload: Uint8Array): ArrayBuffer {
  const json = new TextEncoder().encode(JSON.stringify(header));
  if (json.length > HEADER_MAX) throw new Error("chunk header too large");
  const out = new Uint8Array(3 + 1 + 4 + json.length + payload.length);
  out.set(MAGIC, 0);
  out[3] = 1;
  new DataView(out.buffer).setUint32(4, json.length, false);
  out.set(json, 8);
  out.set(payload, 8 + json.length);
  return out.buffer;
}

export function decodeChunk(data: ArrayBuffer | Uint8Array): DecodedChunk | null {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length < 8) return null;
  if (bytes[0] !== MAGIC[0] || bytes[1] !== MAGIC[1] || bytes[2] !== MAGIC[2] || bytes[3] !== 1) {
    return null;
  }
  const headerLen = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, false);
  if (headerLen === 0 || headerLen > HEADER_MAX || 8 + headerLen > bytes.length) return null;
  let header: unknown;
  try {
    header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerLen)));
  } catch {
    return null;
  }
  if (!isObj(header)) return null;
  const h = header as Record<string, unknown>;
  if (
    typeof h.transferId !== "string" ||
    h.transferId.length === 0 ||
    typeof h.conversationId !== "string" ||
    typeof h.index !== "number" ||
    !Number.isSafeInteger(h.index) ||
    h.index < 0
  ) {
    return null;
  }
  return {
    header: { transferId: h.transferId, conversationId: h.conversationId, index: h.index },
    payload: bytes.subarray(8 + headerLen),
  };
}

export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const source = data instanceof Uint8Array ? data : new Uint8Array(data);
  // Copy into a plain ArrayBuffer-backed view for WebCrypto's BufferSource.
  const bytes = new Uint8Array(new ArrayBuffer(source.byteLength));
  bytes.set(source);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}