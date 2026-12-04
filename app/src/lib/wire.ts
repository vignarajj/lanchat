// Payload protocol carried over WebRTC DataChannels (plan §8/§9).
//
// Signaling never sees these frames. Every envelope is versioned and binds
// the room session, conversation, sender profile and message/transfer id.
// Text is plain text; file bytes use a binary chunk frame with a JSON header.

export const PAYLOAD_VERSION = 1;
export const MAX_TEXT_BYTES = 8 * 1024;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const CHUNK_BYTES = 16 * 1024;
export const OFFER_TTL_MS = 60_000;
export const FILE_NAME_MAX = 120;
export const FILE_TYPE_FALLBACK = "application/octet-stream";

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

export interface MessageFrame extends EnvelopeBase {
  kind: "msg";
  seq: number;
  text: string;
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
  sha256: string;
  chunkSize: number;
  totalChunks: number;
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

export type Envelope =
  | MessageFrame
  | AckFrame
  | TypingFrame
  | FileOfferFrame
  | FileAcceptFrame
  | FileDeclineFrame
  | FileCancelFrame
  | FileEndFrame
  | FileCompleteFrame;

export type Frame = HelloFrame | Envelope;

export function conversationIdFor(a: string, b: string): string {
  return `dm:${[a, b].sort().join("|")}`;
}

export function textBytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function validText(text: unknown): text is string {
  return typeof text === "string" && textBytes(text) <= MAX_TEXT_BYTES;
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

export function validOfferShape(frame: {
  size: number;
  chunkSize: number;
  totalChunks: number;
}): boolean {
  if (!Number.isSafeInteger(frame.size) || frame.size < 0 || frame.size > MAX_FILE_BYTES) return false;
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
    case "msg":
      if (typeof o.seq !== "number" || !Number.isSafeInteger(o.seq) || o.seq < 0) return null;
      if (!validText(o.text)) return null;
      return o as unknown as MessageFrame;
    case "ack":
      if (typeof o.ackId !== "string" || o.ackId.length === 0) return null;
      return o as unknown as AckFrame;
    case "typing":
      return { ...(o as unknown as TypingFrame), typing: o.typing === true };
    case "file-offer": {
      if (typeof o.name !== "string" || typeof o.fileType !== "string") return null;
      if (!validSha256(o.sha256)) return null;
      const offer = o as unknown as FileOfferFrame;
      if (!validOfferShape(offer)) return null;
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