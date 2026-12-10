// Bounded direct file transfer (plan §9 Phase 3).
//
// - offer precedes bytes; receiver consent required; offers expire in 60 s
// - ≤25 MiB, ≤16 KiB chunks, one outgoing + one incoming transfer at a time
// - bounded backpressure: one chunk read/queued at a time, bounded channel
//   buffer, yielding so chat frames stay responsive; the sender also waits
//   for the receiver's progress, so a slow disk does not fill its memory
// - neither end reads the whole file at once: both digest it in segments
// - strict chunk order/count/length + matching digest before completion
// - receiver persists the blob before acknowledging completion; storage
//   failure withholds the success acknowledgment
// - in a chat with a disappearing-message timer (0.5) the offer carries
//   `ttl`; both copies are deleted that long after the transfer completes
//   (or after the offer, if it never completes)

import { SegmentDigest } from "./digest.ts";
import { MemorySink, type FileSink } from "./file-sink.ts";
import type { FileStore } from "./file-store.ts";
import { formatBytes } from "./previews.ts";
import type { Profile } from "./profile.ts";
import { randomId } from "./profile.ts";
import type { ChatStorage, FileRecord, FileTransferState } from "./storage.ts";
import { paceAfter, ProgressThrottle, SendPacer, yieldTask } from "./progress.ts";
import {
  CHUNK_BYTES,
  FILE_TYPE_FALLBACK,
  MAX_FILE_BYTES,
  OFFER_TTL_MS,
  conversationIdFor,
  decodeChunk,
  decodeFrame,
  encodeChunk,
  encodeFrame,
  expectedChunks,
  safeFileType,
  sanitizeFileName,
  validOfferShape,
  validSha256,
  validTtl,
  type FileOfferFrame,
} from "./wire.ts";

export const TRANSFER_HIGH_WATER = 1024 * 1024;
/** Bytes the sender may be ahead of what the receiver has taken. */
export const TRANSFER_WINDOW_BYTES = 16 * 1024 * 1024;
/** Chunks read from the file in one go: about 1 MiB. */
const CHUNKS_PER_READ = 64;
/** How often the receiver reports progress. */
export const TRANSFER_ACK_BYTES = 4 * 1024 * 1024;
export const TRANSFER_STALL_MS = 30_000;
const PROGRESS_PERSIST_EVERY = 32;

export interface FileSource {
  name: string;
  size: number;
  type: string;
  arrayBuffer(): Promise<ArrayBuffer>;
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> };
}

export interface FileTransport {
  isOpen(peerId: string): boolean;
  send(peerId: string, data: string | ArrayBuffer): boolean;
  bufferedAmount(peerId: string): number;
  waitForDrain(peerId: string, highWater?: number): Promise<void>;
  /** Negotiated channel limit (RTCSctpTransport.maxMessageSize), or 0. */
  maxMessageSize(peerId: string): number;
}

export interface FileManagerEvents {
  onChange?: () => void;
  onOffer?: (file: FileRecord, peerId: string) => void;
  onComplete?: (file: FileRecord) => void;
  onStorageError?: (operation: string, error: unknown) => void;
  onNotice?: (text: string) => void;
  /** A disappearing file is due at this local time. */
  onExpiry?: (at: number) => void;
}

export interface FileManagerOptions {
  storage: ChatStorage;
  profile: Profile;
  room: string;
  transport: FileTransport;
  /** Resolve the server peer currently bound to a conversation. */
  peerForConversation: (conversationId: string) => string | undefined;
  /** Persistent profile id announced by a connected peer. */
  peerProfileId: (peerId: string) => string | undefined;
  /** The chat's disappearing-message timer in ms (0 or undefined = off). */
  ttlFor?: (conversationId: string) => number | undefined;
  events?: FileManagerEvents;
  now?: () => number;
  stallMs?: number;
  yield?: () => Promise<void>;
  windowBytes?: number;
  ackBytes?: number;
  /** Disk storage for large incoming files. */
  store?: FileStore;
  /** Largest file that may be held in memory and kept with the chat. */
  memoryBytes?: number;
  maxSendBytes?: number;
  maxReceiveBytes?: number;
}

interface Outgoing {
  record: FileRecord;
  peerId: string;
  source: FileSource;
  blob?: Blob;
  offset: number;
  nextIndex: number;
  pumping: boolean;
  cancelled: boolean;
  /** Bytes the receiver says it has taken. */
  acked: number;
  /** Set while the pump waits for the receiver to catch up. */
  wake?: () => void;
}

interface Incoming {
  record: FileRecord;
  peerId: string;
  sink: FileSink;
  digest: SegmentDigest;
  receivedBytes: number;
  expectedIndex: number;
  takenBytes: number;
  reportedBytes: number;
}

const defaultYield = yieldTask;

export class FileTransferManager {
  private readonly storage: ChatStorage;
  profile: Profile;
  room: string;
  private readonly transport: FileTransport;
  private readonly peerForConversation: (conversationId: string) => string | undefined;
  private readonly peerProfileId: (peerId: string) => string | undefined;
  private readonly ttlFor: (conversationId: string) => number | undefined;
  private readonly events: FileManagerEvents;
  private readonly now: () => number;
  private readonly stallMs: number;
  private readonly yield: () => Promise<void>;
  private readonly windowBytes: number;
  private readonly ackBytes: number;
  private readonly store: FileStore | undefined;
  private readonly memoryBytes: number;
  private readonly maxSendBytes: number;
  private readonly maxReceiveBytes: number;
  /** Coalesces per-chunk progress refreshes (see progress.ts). */
  private readonly progressTick = new ProgressThrottle(() => this.now());

  private outgoing = new Map<string, Outgoing>();
  private incoming = new Map<string, Incoming>();
  private activeOutgoing: string | null = null;
  private activeIncoming: string | null = null;
  private offerTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private stallTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private completeTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(options: FileManagerOptions) {
    this.storage = options.storage;
    this.profile = options.profile;
    this.room = options.room;
    this.transport = options.transport;
    this.peerForConversation = options.peerForConversation;
    this.peerProfileId = options.peerProfileId;
    this.ttlFor = options.ttlFor ?? (() => undefined);
    this.events = options.events ?? {};
    this.now = options.now ?? (() => Date.now());
    this.stallMs = options.stallMs ?? TRANSFER_STALL_MS;
    this.yield = options.yield ?? defaultYield;
    this.windowBytes = options.windowBytes ?? TRANSFER_WINDOW_BYTES;
    this.ackBytes = options.ackBytes ?? TRANSFER_ACK_BYTES;
    this.store = options.store;
    this.memoryBytes = options.memoryBytes ?? MAX_FILE_BYTES;
    this.maxSendBytes = options.maxSendBytes ?? MAX_FILE_BYTES;
    this.maxReceiveBytes = options.maxReceiveBytes ?? MAX_FILE_BYTES;
  }

  /** True while bytes are moving, so leaving the page would break something. */
  get transferring(): boolean {
    return (
      [...this.outgoing.values()].some((o) => o.record.state === "sending" || o.record.state === "waiting") ||
      [...this.incoming.values()].some((i) => i.record.state === "receiving")
    );
  }

  get activeOutgoingId(): string | null {
    return this.activeOutgoing;
  }

  get activeIncomingId(): string | null {
    return this.activeIncoming;
  }

  record(id: string): FileRecord | undefined {
    return this.outgoing.get(id)?.record ?? this.incoming.get(id)?.record;
  }

  async sendFile(
    conversationId: string,
    peerId: string,
    source: FileSource,
    blob?: Blob,
  ): Promise<FileRecord> {
    if (this.activeOutgoing) throw new Error("another outgoing transfer is active");
    if (!this.transport.isOpen(peerId)) throw new Error("peer is offline");
    if (!Number.isSafeInteger(source.size) || source.size < 0 || source.size > this.maxSendBytes) {
      throw new Error(`file is over the ${formatBytes(this.maxSendBytes)} limit`);
    }
    const name = sanitizeFileName(source.name);
    const type = safeFileType(source.type);
    const negotiated = this.transport.maxMessageSize(peerId);
    if (negotiated > 0 && negotiated <= 256) throw new Error("channel message limit too small");
    const chunkSize =
      negotiated > 0 ? Math.max(1, Math.min(CHUNK_BYTES, negotiated - 64)) : CHUNK_BYTES;
    const totalChunks = expectedChunks(source.size, chunkSize);

    const now = this.now();
    const chatTtl = this.ttlFor(conversationId);
    const ttl = validTtl(chatTtl) ? chatTtl : undefined;
    const record: FileRecord = {
      id: randomId(),
      conversationId,
      direction: "out",
      name,
      size: source.size,
      type,
      sha256: "",
      chunkSize,
      totalChunks,
      state: "offering",
      progress: 0,
      createdAt: now,
      updatedAt: now,
      ...(ttl ? { ttl, expiresAt: now + ttl } : {}),
    };
    try {
      await this.storage.putFile(record);
    } catch (error) {
      this.events.onStorageError?.("putFile", error);
      throw new Error("could not store outgoing file metadata");
    }

    const outgoing: Outgoing = {
      record,
      peerId,
      source,
      blob,
      offset: 0,
      nextIndex: 0,
      pumping: false,
      cancelled: false,
      acked: 0,
    };
    this.outgoing.set(record.id, outgoing);
    this.activeOutgoing = record.id;

    const offer: FileOfferFrame = {
      v: 1,
      kind: "file-offer",
      room: this.room,
      conversationId,
      sender: this.profile.id,
      id: record.id,
      ts: now,
      name,
      size: record.size,
      fileType: type,
      chunkSize,
      totalChunks,
      ...(ttl ? { ttl } : {}),
    };
    if (!this.transport.send(peerId, encodeFrame(offer))) {
      await this.failOutgoing(outgoing, "disconnected");
      return record;
    }
    this.armOfferTimer(record.id);
    if (record.expiresAt !== undefined) this.events.onExpiry?.(record.expiresAt);
    this.emitChange();
    return record;
  }

  private armOfferTimer(id: string): void {
    this.clearTimer(this.offerTimers, id);
    this.offerTimers.set(
      id,
      setTimeout(() => {
        this.offerTimers.delete(id);
        const outgoing = this.outgoing.get(id);
        if (outgoing && outgoing.record.state === "offering") {
          void this.cancelOutgoing(outgoing, "offer expired", true);
          return;
        }
        const incoming = this.incoming.get(id);
        if (incoming && incoming.record.state === "waiting") {
          this.declineIncoming(incoming, "expired");
        }
      }, OFFER_TTL_MS),
    );
  }

  /** Receiver consent. */
  async accept(transferId: string): Promise<void> {
    const incoming = this.incoming.get(transferId);
    if (!incoming || incoming.record.state !== "waiting") return;
    if (this.activeIncoming && this.activeIncoming !== transferId) {
      this.declineIncoming(incoming, "busy");
      return;
    }
    this.activeIncoming = transferId;
    this.clearTimer(this.offerTimers, transferId);
    incoming.record.state = "receiving";
    incoming.record.updatedAt = this.now();
    const toDisk = this.store !== undefined && incoming.record.size > this.memoryBytes;
    if (toDisk) incoming.record.onDisk = true;
    await this.persistFile(incoming.record);
    if (toDisk) {
      try {
        const sink = await this.store!.create(transferId);
        incoming.sink = sink;
      } catch (error) {
        this.events.onStorageError?.("create", error);
        await this.rejectIncoming(incoming, "storage");
        return;
      }
      // Cancelled or disconnected while the file was being opened.
      if ((incoming.record.state as FileTransferState) !== "receiving") {
        void incoming.sink.abort();
        return;
      }
    }
    this.sendControl(incoming.peerId, {
      v: 1,
      kind: "file-accept",
      room: this.room,
      conversationId: incoming.record.conversationId,
      sender: this.profile.id,
      id: transferId,
      ts: this.now(),
    });
    this.clearTimer(this.offerTimers, transferId);
    this.armStallTimer(transferId);
    this.emitChange();
  }

  /** Receiver declines consent (or sender cancels its own offer). */
  async decline(transferId: string, reason = "declined"): Promise<void> {
    const incoming = this.incoming.get(transferId);
    if (incoming) {
      this.declineIncoming(incoming, reason);
      return;
    }
    const outgoing = this.outgoing.get(transferId);
    if (outgoing && outgoing.record.state === "offering") {
      await this.cancelOutgoing(outgoing, reason, true);
    }
  }

  private declineIncoming(incoming: Incoming, reason: string): void {
    this.clearTimer(this.offerTimers, incoming.record.id);
    incoming.record.state = "declined";
    incoming.record.error = reason;
    incoming.record.updatedAt = this.now();
    void this.persistFile(incoming.record);
    this.sendControl(incoming.peerId, {
      v: 1,
      kind: "file-decline",
      room: this.room,
      conversationId: incoming.record.conversationId,
      sender: this.profile.id,
      id: incoming.record.id,
      ts: this.now(),
      reason,
    });
    this.releaseIncoming(incoming.record.id);
    this.emitChange();
  }

  /** Cancel from either end; partial data is dropped. */
  async cancel(transferId: string, reason = "cancelled"): Promise<void> {
    const outgoing = this.outgoing.get(transferId);
    if (outgoing) {
      await this.cancelOutgoing(outgoing, reason, true);
      return;
    }
    const incoming = this.incoming.get(transferId);
    if (incoming) {
      this.sendControl(incoming.peerId, {
        v: 1,
        kind: "file-cancel",
        room: this.room,
        conversationId: incoming.record.conversationId,
        sender: this.profile.id,
        id: transferId,
        ts: this.now(),
        reason,
      });
      this.clearTimer(this.stallTimers, transferId);
      this.clearTimer(this.offerTimers, transferId);
      incoming.record.state = "cancelled";
      incoming.record.error = reason;
      incoming.record.updatedAt = this.now();
      await this.persistFile(incoming.record);
      this.releaseIncoming(transferId);
      this.emitChange();
    }
  }

  private async cancelOutgoing(outgoing: Outgoing, reason: string, notify: boolean): Promise<void> {
    if (outgoing.cancelled) return;
    outgoing.cancelled = true;
    this.clearTimer(this.offerTimers, outgoing.record.id);
    this.clearTimer(this.completeTimers, outgoing.record.id);
    outgoing.record.state = "cancelled";
    outgoing.record.error = reason;
    outgoing.record.updatedAt = this.now();
    if (notify && this.transport.isOpen(outgoing.peerId)) {
      this.sendControl(outgoing.peerId, {
        v: 1,
        kind: "file-cancel",
        room: this.room,
        conversationId: outgoing.record.conversationId,
        sender: this.profile.id,
        id: outgoing.record.id,
        ts: this.now(),
        reason,
      });
    }
    await this.persistFile(outgoing.record);
    this.releaseOutgoing(outgoing.record.id);
    this.emitChange();
  }

  /** Retry is a fresh offer from byte zero; never a resume. */
  async retry(transferId: string): Promise<FileRecord | undefined> {
    const outgoing = this.outgoing.get(transferId);
    if (!outgoing) return undefined;
    if (!["failed", "cancelled", "declined", "interrupted"].includes(outgoing.record.state)) {
      return undefined;
    }
    if (this.activeOutgoing) throw new Error("another outgoing transfer is active");
    return this.sendFile(
      outgoing.record.conversationId,
      outgoing.peerId,
      outgoing.source,
      outgoing.blob,
    );
  }

  private async pump(outgoing: Outgoing): Promise<void> {
    if (outgoing.pumping) return;
    outgoing.pumping = true;
    const pacer = new SendPacer(() => this.now());
    const digest = new SegmentDigest();
    // The file is read a block at a time; a read per chunk is far slower.
    let block = new Uint8Array(0);
    let blockStart = 0;
    try {
      while (
        !outgoing.cancelled &&
        outgoing.record.state === "sending" &&
        outgoing.offset < outgoing.record.size
      ) {
        if (!this.transport.isOpen(outgoing.peerId)) throw new Error("disconnected");
        if (outgoing.offset - outgoing.acked >= this.windowBytes) {
          if (!(await this.awaitProgress(outgoing))) throw new Error("stalled");
          continue;
        }
        if (this.transport.bufferedAmount(outgoing.peerId) > TRANSFER_HIGH_WATER) {
          await this.transport.waitForDrain(outgoing.peerId);
          continue;
        }
        const start = outgoing.offset;
        const end = Math.min(start + outgoing.record.chunkSize, outgoing.record.size);
        if (end > blockStart + block.length) {
          const blockEnd = Math.min(start + outgoing.record.chunkSize * CHUNKS_PER_READ, outgoing.record.size);
          block = new Uint8Array(await outgoing.source.slice(start, blockEnd).arrayBuffer());
          blockStart = start;
        }
        const payload = block.subarray(start - blockStart, end - blockStart);
        if (payload.length !== end - start) throw new Error("short file read");
        const frame = encodeChunk(
          {
            transferId: outgoing.record.id,
            conversationId: outgoing.record.conversationId,
            index: outgoing.nextIndex,
          },
          payload,
        );
        digest.update(payload);
        // Counted before sending: a report may come back at once.
        outgoing.offset = end;
        if (!this.transport.send(outgoing.peerId, frame)) throw new Error("disconnected");
        outgoing.nextIndex += 1;
        outgoing.record.progress = end;
        outgoing.record.updatedAt = this.now();
        if (
          outgoing.nextIndex % PROGRESS_PERSIST_EVERY === 0 ||
          outgoing.offset >= outgoing.record.size
        ) {
          await this.persistFile(outgoing.record);
        }
        if (this.progressTick.ready(outgoing.offset >= outgoing.record.size)) this.emitChange();
        // Pace the send rate and let text/ack frames interleave.
        await paceAfter(pacer, payload.length, this.yield);
      }
      const sha256 = await digest.hex();
      if (outgoing.cancelled || outgoing.record.state !== "sending") return;
      outgoing.record.sha256 = sha256;
      outgoing.record.state = "waiting";
      this.sendControl(outgoing.peerId, {
        v: 1,
        kind: "file-end",
        room: this.room,
        conversationId: outgoing.record.conversationId,
        sender: this.profile.id,
        id: outgoing.record.id,
        ts: this.now(),
        totalBytes: outgoing.record.size,
        totalChunks: outgoing.record.totalChunks,
        sha256,
      });
      // The answer may already be in; do not write "waiting" over it.
      if ((outgoing.record.state as FileTransferState) !== "waiting") return;
      outgoing.record.updatedAt = this.now();
      await this.persistFile(outgoing.record);
      this.armCompleteTimer(outgoing.record.id);
      this.emitChange();
    } catch (error) {
      await this.failOutgoing(outgoing, error instanceof Error ? error.message : String(error));
    } finally {
      outgoing.pumping = false;
    }
  }

  /** False when the receiver went quiet for the stall window. */
  private awaitProgress(outgoing: Outgoing): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => done(false), this.stallMs);
      const done = (heard: boolean) => {
        clearTimeout(timer);
        outgoing.wake = undefined;
        resolve(heard);
      };
      outgoing.wake = () => done(true);
    });
  }

  private async failOutgoing(outgoing: Outgoing, reason: string): Promise<void> {
    if (outgoing.cancelled) return;
    outgoing.cancelled = true;
    this.clearTimer(this.offerTimers, outgoing.record.id);
    this.clearTimer(this.completeTimers, outgoing.record.id);
    outgoing.record.state = reason === "disconnected" ? "interrupted" : "failed";
    outgoing.record.error = reason;
    outgoing.record.updatedAt = this.now();
    await this.persistFile(outgoing.record);
    this.releaseOutgoing(outgoing.record.id);
    this.emitChange();
  }

  private armCompleteTimer(id: string): void {
    this.clearTimer(this.completeTimers, id);
    this.completeTimers.set(
      id,
      setTimeout(() => {
        this.completeTimers.delete(id);
        const outgoing = this.outgoing.get(id);
        if (outgoing && outgoing.record.state === "waiting") {
          void this.failOutgoing(outgoing, "no completion acknowledgment");
        }
      }, this.stallMs),
    );
  }

  private armStallTimer(id: string): void {
    this.clearTimer(this.stallTimers, id);
    this.stallTimers.set(
      id,
      setTimeout(() => {
        this.stallTimers.delete(id);
        const incoming = this.incoming.get(id);
        if (incoming && incoming.record.state === "receiving") {
          void this.failIncoming(incoming, "stalled").then(() => {
            if (this.transport.isOpen(incoming.peerId)) {
              this.sendComplete(incoming.peerId, incoming.record, false, "stalled");
            }
          });
        }
      }, this.stallMs),
    );
  }

  private async rejectIncoming(incoming: Incoming, reason: string): Promise<void> {
    await this.failIncoming(incoming, reason);
    if (this.transport.isOpen(incoming.peerId)) {
      this.sendComplete(incoming.peerId, incoming.record, false, reason);
    }
  }

  private async failIncoming(incoming: Incoming, reason: string): Promise<void> {
    this.clearTimer(this.stallTimers, incoming.record.id);
    this.clearTimer(this.offerTimers, incoming.record.id);
    incoming.record.state = reason === "disconnected" ? "interrupted" : "failed";
    incoming.record.error = reason;
    incoming.record.updatedAt = this.now();
    await this.persistFile(incoming.record);
    this.releaseIncoming(incoming.record.id);
    this.emitChange();
  }

  /** Route one untrusted DataChannel frame (text or binary). */
  receive(peerId: string, data: string | ArrayBuffer): void {
    if (typeof data !== "string") {
      this.handleChunk(peerId, data);
      return;
    }
    const frame = decodeFrame(data);
    // Only direct file frames are ours; chat, group (incl. group-file-*) and
    // status frames are routed to their own managers.
    if (!frame || !frame.kind.startsWith("file-")) return;
    if (frame.room !== this.room) return;
    if (frame.sender !== this.peerProfileId(peerId)) {
      this.events.onNotice?.("dropped file frame with spoofed sender");
      return;
    }
    const expectedConversation = conversationIdFor(this.profile.id, frame.sender);
    if (frame.conversationId !== expectedConversation) {
      this.events.onNotice?.("dropped file frame for another conversation");
      return;
    }
    switch (frame.kind) {
      case "file-offer":
        void this.handleOffer(peerId, frame);
        break;
      case "file-accept": {
        const outgoing = this.outgoing.get(frame.id);
        if (!outgoing || outgoing.peerId !== peerId) return;
        if (outgoing.record.state !== "offering") {
          // The offer was cancelled/expired while accept was in flight.
          this.sendControl(peerId, {
            v: 1,
            kind: "file-cancel",
            room: this.room,
            conversationId: outgoing.record.conversationId,
            sender: this.profile.id,
            id: outgoing.record.id,
            ts: this.now(),
            reason: "offer no longer active",
          });
          return;
        }
        this.clearTimer(this.offerTimers, frame.id);
        outgoing.record.state = "sending";
        outgoing.record.updatedAt = this.now();
        void this.persistFile(outgoing.record);
        this.emitChange();
        void this.pump(outgoing);
        break;
      }
      case "file-decline": {
        const outgoing = this.outgoing.get(frame.id);
        if (!outgoing || outgoing.peerId !== peerId) return;
        this.clearTimer(this.offerTimers, frame.id);
        outgoing.cancelled = true;
        outgoing.record.state = "declined";
        outgoing.record.error = frame.reason || "declined";
        outgoing.record.updatedAt = this.now();
        void this.persistFile(outgoing.record);
        this.releaseOutgoing(frame.id);
        this.emitChange();
        break;
      }
      case "file-cancel": {
        const outgoing = this.outgoing.get(frame.id);
        if (outgoing && outgoing.peerId === peerId) {
          outgoing.cancelled = true;
          this.clearTimer(this.offerTimers, frame.id);
          this.clearTimer(this.completeTimers, frame.id);
          outgoing.record.state = "cancelled";
          outgoing.record.error = frame.reason || "cancelled";
          outgoing.record.updatedAt = this.now();
          void this.persistFile(outgoing.record);
          this.releaseOutgoing(frame.id);
          this.emitChange();
          return;
        }
        const incoming = this.incoming.get(frame.id);
        if (incoming && incoming.peerId === peerId) {
          this.clearTimer(this.stallTimers, frame.id);
          this.clearTimer(this.offerTimers, frame.id);
          incoming.record.state = "cancelled";
          incoming.record.error = frame.reason || "cancelled";
          incoming.record.updatedAt = this.now();
          void this.persistFile(incoming.record);
          this.releaseIncoming(frame.id);
          this.emitChange();
        }
        break;
      }
      case "file-end":
        void this.handleEnd(peerId, frame);
        break;
      case "file-progress": {
        const outgoing = this.outgoing.get(frame.id);
        if (!outgoing || outgoing.peerId !== peerId || frame.received > outgoing.offset) return;
        outgoing.acked = Math.max(outgoing.acked, frame.received);
        outgoing.wake?.();
        break;
      }
      case "file-complete": {
        const outgoing = this.outgoing.get(frame.id);
        if (!outgoing || outgoing.peerId !== peerId) return;
        this.clearTimer(this.completeTimers, frame.id);
        if (frame.ok) {
          outgoing.record.state = "complete";
          outgoing.record.error = undefined;
          outgoing.record.progress = outgoing.record.size;
          // Keep a local copy of small files; the sender has the original.
          if (outgoing.blob && outgoing.record.size <= this.memoryBytes) outgoing.record.blob = outgoing.blob;
        } else {
          outgoing.record.state = "failed";
          outgoing.record.error = frame.error || "receiver failed";
        }
        outgoing.record.updatedAt = this.now();
        this.restartExpiry(outgoing.record);
        void this.persistFile(outgoing.record).then(() => this.events.onComplete?.(outgoing.record));
        this.releaseOutgoing(frame.id);
        this.emitChange();
        break;
      }
      default:
        break;
    }
  }

  private async handleOffer(peerId: string, frame: FileOfferFrame): Promise<void> {
    if (!validOfferShape(frame, Number.MAX_SAFE_INTEGER)) {
      this.sendDeclineRaw(peerId, frame.conversationId, frame.id, "invalid offer");
      return;
    }
    const refusal = await this.refusal(frame.size);
    if (refusal) {
      this.sendDeclineRaw(peerId, frame.conversationId, frame.id, refusal);
      this.events.onNotice?.(`Refused ${sanitizeFileName(frame.name)} (${formatBytes(frame.size)}): ${refusal}.`);
      return;
    }
    // A reused id must not overwrite an earlier file.
    if (!this.incoming.has(frame.id) && (await this.storage.getFile(frame.id).catch(() => undefined))) {
      this.sendDeclineRaw(peerId, frame.conversationId, frame.id, "busy");
      return;
    }
    if (this.incoming.has(frame.id) || this.activeIncoming) {
      this.sendDeclineRaw(peerId, frame.conversationId, frame.id, "busy");
      return;
    }
    const now = this.now();
    const record: FileRecord = {
      id: frame.id,
      conversationId: frame.conversationId,
      direction: "in",
      name: sanitizeFileName(frame.name),
      size: frame.size,
      type: safeFileType(frame.fileType),
      sha256: "",
      chunkSize: frame.chunkSize,
      totalChunks: frame.totalChunks,
      state: "waiting",
      progress: 0,
      createdAt: now,
      updatedAt: now,
      ...(frame.ttl ? { ttl: frame.ttl, expiresAt: now + frame.ttl } : {}),
    };
    try {
      await this.storage.putFile(record);
    } catch (error) {
      this.events.onStorageError?.("putFile", error);
      this.sendDeclineRaw(peerId, frame.conversationId, frame.id, "storage");
      return;
    }
    this.incoming.set(record.id, {
      record,
      peerId,
      sink: new MemorySink(),
      digest: new SegmentDigest(),
      receivedBytes: 0,
      expectedIndex: 0,
      takenBytes: 0,
      reportedBytes: 0,
    });
    // Reserve the single incoming slot while the consent prompt is open.
    this.activeIncoming = record.id;
    this.armOfferTimer(record.id);
    if (record.expiresAt !== undefined) this.events.onExpiry?.(record.expiresAt);
    this.events.onOffer?.(record, peerId);
    this.emitChange();
  }

  /** Why this device cannot take a file of this size, if it cannot. */
  private async refusal(size: number): Promise<string | undefined> {
    if (size > this.maxReceiveBytes) return `too large (limit ${formatBytes(this.maxReceiveBytes)} on that device)`;
    if (!this.store || size <= this.memoryBytes) return undefined;
    const free = await this.store.freeBytes();
    return free !== undefined && size > free ? "not enough space" : undefined;
  }

  private sendDeclineRaw(peerId: string, conversationId: string, id: string, reason: string): void {
    this.sendControl(peerId, {
      v: 1,
      kind: "file-decline",
      room: this.room,
      conversationId,
      sender: this.profile.id,
      id,
      ts: this.now(),
      reason,
    });
  }

  private handleChunk(peerId: string, data: ArrayBuffer): void {
    const decoded = decodeChunk(data);
    if (!decoded) {
      const active = this.activeIncoming ? this.incoming.get(this.activeIncoming) : undefined;
      if (active && active.peerId === peerId && active.record.state === "receiving") {
        void this.rejectIncoming(active, "malformed chunk");
      }
      return;
    }
    const { header, payload } = decoded;
    const incoming = this.incoming.get(header.transferId);
    // Group-file and status chunks share the channel: ignore ones not ours.
    if (!incoming || incoming.peerId !== peerId || incoming.record.state !== "receiving") return;
    if (header.conversationId !== incoming.record.conversationId) {
      void this.rejectIncoming(incoming, "conversation mismatch");
      return;
    }
    if (header.index >= incoming.record.totalChunks) {
      void this.rejectIncoming(incoming, "unexpected chunk");
      return;
    }
    if (header.index !== incoming.expectedIndex) {
      void this.rejectIncoming(incoming, "out-of-order chunk");
      return;
    }
    const expectedLength =
      header.index === incoming.record.totalChunks - 1
        ? incoming.record.size - incoming.record.chunkSize * header.index
        : incoming.record.chunkSize;
    if (payload.length !== expectedLength || payload.length > CHUNK_BYTES) {
      void this.rejectIncoming(incoming, "malformed chunk length");
      return;
    }
    const bytes = new Uint8Array(payload);
    incoming.digest.update(bytes);
    void this.take(incoming, bytes);
    incoming.receivedBytes += payload.length;
    incoming.expectedIndex += 1;
    incoming.record.progress = incoming.receivedBytes;
    incoming.record.updatedAt = this.now();
    if (
      incoming.expectedIndex % PROGRESS_PERSIST_EVERY === 0 ||
      incoming.expectedIndex >= incoming.record.totalChunks
    ) {
      void this.persistFile(incoming.record);
    }
    this.armStallTimer(incoming.record.id);
    if (this.progressTick.ready(incoming.expectedIndex >= incoming.record.totalChunks)) this.emitChange();
  }

  /** Hand one chunk to the sink, and tell the sender how far we have got. */
  private async take(incoming: Incoming, bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    const length = bytes.length;
    try {
      const written = incoming.sink.write(bytes);
      if (written) await written;
    } catch (error) {
      if (incoming.record.state === "receiving") {
        this.events.onStorageError?.("write", error);
        await this.rejectIncoming(incoming, "storage");
      }
      return;
    }
    incoming.takenBytes += length;
    if (incoming.record.state !== "receiving") return;
    if (incoming.takenBytes - incoming.reportedBytes < this.ackBytes) return;
    incoming.reportedBytes = incoming.takenBytes;
    this.sendControl(incoming.peerId, {
      v: 1,
      kind: "file-progress",
      room: this.room,
      conversationId: incoming.record.conversationId,
      sender: this.profile.id,
      id: incoming.record.id,
      ts: this.now(),
      received: incoming.takenBytes,
    });
  }

  private async handleEnd(
    peerId: string,
    frame: Extract<ReturnType<typeof decodeFrame>, { kind: "file-end" }>,
  ): Promise<void> {
    const incoming = this.incoming.get(frame.id);
    if (!incoming || incoming.peerId !== peerId || incoming.record.state !== "receiving") return;
    this.clearTimer(this.stallTimers, frame.id);
    const record = incoming.record;
    if (
      frame.totalBytes !== record.size ||
      frame.totalChunks !== record.totalChunks ||
      incoming.receivedBytes !== record.size ||
      incoming.expectedIndex !== record.totalChunks
    ) {
      await this.failIncoming(incoming, "incomplete transfer");
      this.sendComplete(peerId, record, false, "incomplete transfer");
      return;
    }
    let blob: Blob;
    try {
      const actual = await incoming.digest.hex();
      if (actual !== frame.sha256) {
        await this.failIncoming(incoming, "integrity check failed");
        this.sendComplete(peerId, record, false, "integrity check failed");
        return;
      }
      record.sha256 = actual;
      blob = await incoming.sink.finish(record.type || FILE_TYPE_FALLBACK);
      if (record.onDisk && blob.size !== record.size) throw new Error("file was not fully written");
      // Cancelled or disconnected while we were checking.
      if ((record.state as FileTransferState) !== "receiving") return;
    } catch (error) {
      await this.failIncoming(incoming, `decode failed: ${String(error)}`);
      this.sendComplete(peerId, record, false, "decode failed");
      return;
    }
    record.state = "complete";
    record.progress = record.size;
    // A file on disk is read from there; copying it into the database would double it.
    if (!record.onDisk) record.blob = blob;
    record.error = undefined;
    record.updatedAt = this.now();
    this.restartExpiry(record);
    try {
      // Durable receiver copy first — only then acknowledge completion.
      await this.storage.putFile(record);
    } catch (error) {
      record.state = "failed";
      record.error = "storage";
      delete record.blob;
      await this.persistFile(record);
      this.events.onStorageError?.("putFile", error);
      this.sendComplete(peerId, record, false, "storage");
      this.releaseIncoming(record.id);
      this.emitChange();
      return;
    }
    this.sendComplete(peerId, record, true, "");
    this.events.onComplete?.(record);
    this.releaseIncoming(record.id);
    this.emitChange();
  }

  private sendComplete(peerId: string, record: FileRecord, ok: boolean, error: string): void {
    this.sendControl(peerId, {
      v: 1,
      kind: "file-complete",
      room: this.room,
      conversationId: record.conversationId,
      sender: this.profile.id,
      id: record.id,
      ts: this.now(),
      ok,
      error,
    });
  }

  private sendControl(
    peerId: string,
    frame:
      | { v: 1; kind: "file-progress"; room: string; conversationId: string; sender: string; id: string; ts: number; received: number }
      | { v: 1; kind: "file-accept"; room: string; conversationId: string; sender: string; id: string; ts: number }
      | { v: 1; kind: "file-decline" | "file-cancel"; room: string; conversationId: string; sender: string; id: string; ts: number; reason: string }
      | { v: 1; kind: "file-end"; room: string; conversationId: string; sender: string; id: string; ts: number; totalBytes: number; totalChunks: number; sha256: string }
      | { v: 1; kind: "file-complete"; room: string; conversationId: string; sender: string; id: string; ts: number; ok: boolean; error: string },
  ): void {
    this.transport.send(peerId, encodeFrame(frame));
  }

  /** A disappearing file's countdown starts again when the transfer ends. */
  private restartExpiry(record: FileRecord): void {
    if (!record.ttl) return;
    record.expiresAt = this.now() + record.ttl;
    this.events.onExpiry?.(record.expiresAt);
  }

  private async persistFile(record: FileRecord): Promise<void> {
    try {
      await this.storage.putFile(record);
    } catch (error) {
      this.events.onStorageError?.("putFile", error);
    }
  }

  private releaseOutgoing(id: string): void {
    // A pump waiting for progress must notice that the transfer is over.
    this.outgoing.get(id)?.wake?.();
    // Keep the record/source for the session so manual retry and the file
    // card remain usable; only the single-flight slot is released.
    if (this.activeOutgoing === id) this.activeOutgoing = null;
  }

  private releaseIncoming(id: string): void {
    const incoming = this.incoming.get(id);
    // Drop buffered chunks promptly; the metadata record stays readable.
    if (incoming && incoming.record.state !== "complete") void incoming.sink.abort();
    if (this.activeIncoming === id) this.activeIncoming = null;
  }

  private clearTimer(map: Map<string, ReturnType<typeof setTimeout>>, id: string): void {
    const timer = map.get(id);
    if (timer) clearTimeout(timer);
    map.delete(id);
  }

  /** Cancel in-memory transfers for a conversation; storage is cleared by
   * the data-controls layer in the same operation. */
  async cancelForConversation(conversationId: string): Promise<void> {
    const work: Promise<void>[] = [];
    for (const outgoing of [...this.outgoing.values()]) {
      if (outgoing.record.conversationId === conversationId) {
        work.push(this.cancelOutgoing(outgoing, "history cleared", false));
      }
    }
    for (const incoming of [...this.incoming.values()]) {
      if (incoming.record.conversationId === conversationId) {
        this.clearTimer(this.stallTimers, incoming.record.id);
        this.clearTimer(this.offerTimers, incoming.record.id);
        incoming.record.state = "cancelled";
        incoming.record.error = "history cleared";
        this.releaseIncoming(incoming.record.id);
      }
    }
    await Promise.all(work);
    this.emitChange();
  }

  async cancelAll(): Promise<void> {
    const work: Promise<void>[] = [];
    for (const outgoing of [...this.outgoing.values()]) {
      work.push(this.cancelOutgoing(outgoing, "history cleared", false));
    }
    for (const incoming of [...this.incoming.values()]) {
      this.clearTimer(this.stallTimers, incoming.record.id);
      this.clearTimer(this.offerTimers, incoming.record.id);
      incoming.record.state = "cancelled";
      incoming.record.error = "history cleared";
      this.releaseIncoming(incoming.record.id);
    }
    await Promise.all(work);
    this.emitChange();
  }

  handlePeerClose(peerId: string): void {
    const live = new Set(["offering", "waiting", "sending", "receiving"]);
    for (const outgoing of [...this.outgoing.values()]) {
      if (outgoing.peerId === peerId && live.has(outgoing.record.state)) {
        void this.failOutgoing(outgoing, "disconnected");
      }
    }
    for (const incoming of [...this.incoming.values()]) {
      if (incoming.peerId === peerId && live.has(incoming.record.state)) {
        void this.failIncoming(incoming, "disconnected");
      }
    }
  }

  dispose(): void {
    for (const incoming of this.incoming.values()) {
      if (incoming.record.state !== "complete") void incoming.sink.abort();
    }
    for (const id of this.offerTimers.keys()) this.clearTimer(this.offerTimers, id);
    for (const id of this.stallTimers.keys()) this.clearTimer(this.stallTimers, id);
    for (const id of this.completeTimers.keys()) this.clearTimer(this.completeTimers, id);
  }

  private emitChange(): void {
    this.events.onChange?.();
  }
}