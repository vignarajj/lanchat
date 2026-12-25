// Bounded direct file transfer (plan §9 Phase 3).
//
// - offer precedes bytes; receiver consent required; offers expire in 5 min
// - several files are one question (file-batch); only the files named in an
//   accepted batch are then taken without asking, each once
// - ≤16 KiB chunks; one transfer at a time per person in each direction, the
//   rest wait their turn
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
  MAX_BATCH_FILES,
  MAX_FILE_BYTES,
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
  type BatchFile,
  type FileBatchFrame,
  type FileBatchReplyFrame,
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
/** How long a person has to answer. */
export const DIRECT_OFFER_TTL_MS = 5 * 60_000;
/** Unanswered batches one person may have waiting. */
const PENDING_BATCHES_PER_PEER = 5;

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

export interface OutgoingFile {
  source: FileSource;
  blob?: Blob;
}

/** A batch put to this person, until they have answered. */
export interface IncomingBatch {
  id: string;
  peerId: string;
  conversationId: string;
  files: { id: string; name: string; size: number; type: string }[];
  /** Files this device cannot take, with why. */
  refused: { id: string; name: string; size: number; reason: string }[];
  expiresAt: number;
}

export interface FileManagerEvents {
  onChange?: () => void;
  onOffer?: (file: FileRecord, peerId: string) => void;
  onBatch?: (batch: IncomingBatch, peerId: string) => void;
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

/** An accepted batch: the offers still expected from it. */
interface Expected {
  peerId: string;
  conversationId: string;
  files: Map<string, BatchFile>;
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
  private maxSendBytes: number;
  private maxReceiveBytes: number;
  /** Coalesces per-chunk progress refreshes (see progress.ts). */
  private readonly progressTick = new ProgressThrottle(() => this.now());

  private outgoing = new Map<string, Outgoing>();
  private incoming = new Map<string, Incoming>();
  /** One transfer at a time per person, in each direction (peer → transfer). */
  private activeOutgoing = new Map<string, string>();
  private activeIncoming = new Map<string, string>();
  /** Transfers waiting for their turn, per person. */
  private queues = new Map<string, string[]>();
  private sentBatches = new Map<string, { peerId: string; ids: string[] }>();
  private asked = new Map<string, IncomingBatch & { manifest: Map<string, BatchFile> }>();
  private expected = new Map<string, Expected>();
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

  /** The admin's limit can change while the app is open. */
  setLimits(send: number, receive: number): void {
    this.maxSendBytes = send;
    this.maxReceiveBytes = receive;
  }

  /** True while bytes are moving, so leaving the page would break something. */
  get transferring(): boolean {
    return (
      [...this.queues.values()].some((queue) => queue.length > 0) ||
      [...this.outgoing.values()].some((o) => o.record.state === "sending" || o.record.state === "waiting") ||
      [...this.incoming.values()].some((i) => i.record.state === "receiving")
    );
  }

  get activeOutgoingId(): string | null {
    return this.activeOutgoing.values().next().value ?? null;
  }

  get activeIncomingId(): string | null {
    return this.activeIncoming.values().next().value ?? null;
  }

  /** Batches waiting for this person's answer, newest first. */
  get pendingBatches(): IncomingBatch[] {
    return [...this.asked.values()].map(({ manifest: _manifest, ...batch }) => batch).reverse();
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
    this.checkSendable(peerId, [source]);
    const outgoing = await this.prepare(conversationId, peerId, { source, blob });
    this.enqueue(peerId, outgoing.record.id);
    this.startNext(peerId);
    this.emitChange();
    return outgoing.record;
  }

  /** Several files with one question for the receiver. */
  async sendBatch(conversationId: string, peerId: string, files: OutgoingFile[]): Promise<FileRecord[]> {
    if (files.length === 1) return [await this.sendFile(conversationId, peerId, files[0]!.source, files[0]!.blob)];
    if (files.length === 0 || files.length > MAX_BATCH_FILES) {
      throw new Error(`send between 1 and ${MAX_BATCH_FILES} files at a time`);
    }
    this.checkSendable(peerId, files.map((f) => f.source));
    const prepared: Outgoing[] = [];
    for (const file of files) prepared.push(await this.prepare(conversationId, peerId, file));

    const id = randomId();
    this.sentBatches.set(id, { peerId, ids: prepared.map((o) => o.record.id) });
    const sent = this.transport.send(
      peerId,
      encodeFrame({
        v: 1,
        kind: "file-batch",
        room: this.room,
        conversationId,
        sender: this.profile.id,
        id,
        ts: this.now(),
        files: prepared.map(({ record }) => ({ id: record.id, name: record.name, size: record.size, fileType: record.type })),
      }),
    );
    if (!sent) {
      this.sentBatches.delete(id);
      for (const outgoing of prepared) await this.failOutgoing(outgoing, "disconnected");
    } else if (this.sentBatches.has(id)) {
      this.setTimer(this.offerTimers, id, DIRECT_OFFER_TTL_MS, () => this.expireSentBatch(id));
    }
    this.emitChange();
    return prepared.map((o) => o.record);
  }

  private checkSendable(peerId: string, sources: FileSource[]): void {
    if (!this.transport.isOpen(peerId)) throw new Error("peer is offline");
    for (const source of sources) {
      if (!Number.isSafeInteger(source.size) || source.size < 0 || source.size > this.maxSendBytes) {
        throw new Error(`${sanitizeFileName(source.name)} is over the ${formatBytes(this.maxSendBytes)} limit`);
      }
    }
    const negotiated = this.transport.maxMessageSize(peerId);
    if (negotiated > 0 && negotiated <= 256) throw new Error("channel message limit too small");
  }

  /** Record one file that is going to be sent. */
  private async prepare(conversationId: string, peerId: string, file: OutgoingFile): Promise<Outgoing> {
    const { source, blob } = file;
    const negotiated = this.transport.maxMessageSize(peerId);
    const chunkSize =
      negotiated > 0 ? Math.max(1, Math.min(CHUNK_BYTES, negotiated - 64)) : CHUNK_BYTES;
    const now = this.now();
    const chatTtl = this.ttlFor(conversationId);
    const ttl = validTtl(chatTtl) ? chatTtl : undefined;
    const record: FileRecord = {
      id: randomId(),
      conversationId,
      direction: "out",
      name: sanitizeFileName(source.name),
      size: source.size,
      type: safeFileType(source.type),
      sha256: "",
      chunkSize,
      totalChunks: expectedChunks(source.size, chunkSize),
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
    if (record.expiresAt !== undefined) this.events.onExpiry?.(record.expiresAt);
    return outgoing;
  }

  private enqueue(peerId: string, id: string): void {
    const queue = this.queues.get(peerId);
    if (queue) queue.push(id);
    else this.queues.set(peerId, [id]);
  }

  /** Offer the next waiting file, if that person is free. */
  private startNext(peerId: string): void {
    if (this.activeOutgoing.has(peerId)) return;
    const queue = this.queues.get(peerId) ?? [];
    while (queue.length > 0) {
      const outgoing = this.outgoing.get(queue.shift()!);
      // Cancelled while it waited.
      if (!outgoing || outgoing.record.state !== "offering") continue;
      const { record } = outgoing;
      this.activeOutgoing.set(peerId, record.id);
      const offer: FileOfferFrame = {
        v: 1,
        kind: "file-offer",
        room: this.room,
        conversationId: record.conversationId,
        sender: this.profile.id,
        id: record.id,
        ts: this.now(),
        name: record.name,
        size: record.size,
        fileType: record.type,
        chunkSize: record.chunkSize,
        totalChunks: record.totalChunks,
        ...(record.ttl ? { ttl: record.ttl } : {}),
      };
      // Armed first: the answer may arrive while the offer is being sent.
      this.armOfferTimer(record.id);
      if (!this.transport.send(peerId, encodeFrame(offer))) void this.failOutgoing(outgoing, "disconnected");
      return;
    }
  }

  private expireSentBatch(id: string): void {
    const batch = this.sentBatches.get(id);
    if (!batch) return;
    this.sentBatches.delete(id);
    const [first] = batch.ids;
    const conversationId = first ? this.outgoing.get(first)?.record.conversationId : undefined;
    if (conversationId) this.sendCancel(batch.peerId, conversationId, id, "offer expired");
    for (const fileId of batch.ids) {
      const outgoing = this.outgoing.get(fileId);
      if (outgoing && outgoing.record.state === "offering") void this.cancelOutgoing(outgoing, "offer expired", false);
    }
  }

  private handleBatchReply(peerId: string, frame: FileBatchReplyFrame): void {
    const batch = this.sentBatches.get(frame.id);
    if (!batch || batch.peerId !== peerId) return;
    this.sentBatches.delete(frame.id);
    this.clearTimer(this.offerTimers, frame.id);
    const accepted = new Set(frame.accepted);
    const reasons = new Map(frame.refused.map((r) => [r.id, r.reason]));
    for (const fileId of batch.ids) {
      const outgoing = this.outgoing.get(fileId);
      if (!outgoing || outgoing.record.state !== "offering") continue;
      if (accepted.has(fileId)) {
        this.enqueue(peerId, fileId);
        continue;
      }
      outgoing.cancelled = true;
      outgoing.record.state = "declined";
      outgoing.record.error = reasons.get(fileId) ?? "declined";
      outgoing.record.updatedAt = this.now();
      void this.persistFile(outgoing.record);
    }
    this.startNext(peerId);
    this.emitChange();
  }

  // ---- receiving a batch ----

  private async handleBatch(peerId: string, frame: FileBatchFrame): Promise<void> {
    if (this.asked.has(frame.id) || this.expected.has(frame.id)) return;
    const files: IncomingBatch["files"] = [];
    const refused: IncomingBatch["refused"] = [];
    const manifest = new Map<string, BatchFile>();
    const waiting = [...this.asked.values()].filter((b) => b.peerId === peerId).length;
    // Disk space is shared, so each file is checked against what is left.
    let spoken = 0;
    for (const file of frame.files) {
      const name = sanitizeFileName(file.name);
      let reason = waiting >= PENDING_BATCHES_PER_PEER ? "busy" : await this.refusal(file.size, spoken);
      if (!reason && (this.incoming.has(file.id) || (await this.storage.getFile(file.id).catch(() => undefined)))) {
        reason = "busy";
      }
      if (reason) {
        refused.push({ id: file.id, name, size: file.size, reason });
        continue;
      }
      if (file.size > this.memoryBytes) spoken += file.size;
      manifest.set(file.id, file);
      files.push({ id: file.id, name, size: file.size, type: safeFileType(file.fileType) });
    }
    const batch = {
      id: frame.id,
      peerId,
      conversationId: frame.conversationId,
      files,
      refused,
      expiresAt: this.now() + DIRECT_OFFER_TTL_MS,
      manifest,
    };
    if (files.length === 0) {
      this.sendBatchReply(batch, [], refused);
      this.events.onNotice?.(`Refused ${refused.length} file${refused.length === 1 ? "" : "s"}: ${refused[0]!.reason}.`);
      return;
    }
    this.asked.set(frame.id, batch);
    this.setTimer(this.offerTimers, frame.id, DIRECT_OFFER_TTL_MS, () => this.declineBatch(frame.id, "expired"));
    this.events.onBatch?.(batch, peerId);
    this.emitChange();
  }

  /** Receiver consent for every file in the batch that this device can take. */
  acceptBatch(batchId: string): void {
    const batch = this.asked.get(batchId);
    if (!batch) return;
    this.asked.delete(batchId);
    this.clearTimer(this.offerTimers, batchId);
    this.expected.set(batchId, {
      peerId: batch.peerId,
      conversationId: batch.conversationId,
      files: batch.manifest,
    });
    this.sendBatchReply(batch, [...batch.manifest.keys()], batch.refused);
    this.emitChange();
  }

  declineBatch(batchId: string, reason = "declined"): void {
    const batch = this.asked.get(batchId);
    if (!batch) return;
    this.asked.delete(batchId);
    this.clearTimer(this.offerTimers, batchId);
    this.sendBatchReply(batch, [], [...batch.files.map((f) => ({ id: f.id, reason })), ...batch.refused]);
    this.emitChange();
  }

  private sendBatchReply(
    batch: { id: string; peerId: string; conversationId: string },
    accepted: string[],
    refused: { id: string; reason: string }[],
  ): void {
    this.transport.send(
      batch.peerId,
      encodeFrame({
        v: 1,
        kind: "file-batch-reply",
        room: this.room,
        conversationId: batch.conversationId,
        sender: this.profile.id,
        id: batch.id,
        ts: this.now(),
        accepted,
        refused: refused.map(({ id, reason }) => ({ id, reason })),
      }),
    );
  }

  /** True when this offer is one the person already agreed to in a batch. */
  private claimExpected(peerId: string, frame: FileOfferFrame): boolean {
    for (const [batchId, batch] of this.expected) {
      if (batch.peerId !== peerId || batch.conversationId !== frame.conversationId) continue;
      const file = batch.files.get(frame.id);
      if (!file) continue;
      batch.files.delete(frame.id);
      if (batch.files.size === 0) this.expected.delete(batchId);
      return file.name === frame.name && file.size === frame.size && file.fileType === frame.fileType;
    }
    return false;
  }

  /** The sender withdrew a whole batch, or one file of it. */
  private forgetFromBatches(peerId: string, id: string): void {
    for (const batches of [this.asked, this.expected] as const) {
      for (const [batchId, batch] of batches) {
        if (batch.peerId !== peerId) continue;
        if (batchId === id) {
          batches.delete(batchId);
          this.clearTimer(this.offerTimers, batchId);
          this.emitChange();
        } else if ("manifest" in batch && batch.manifest.delete(id)) {
          batch.files = batch.files.filter((f) => f.id !== id);
          if (batch.files.length === 0) {
            batches.delete(batchId);
            this.clearTimer(this.offerTimers, batchId);
          }
          this.emitChange();
        } else if (!("manifest" in batch)) {
          batch.files.delete(id);
        }
      }
    }
  }

  private setTimer(
    map: Map<string, ReturnType<typeof setTimeout>>,
    id: string,
    ms: number,
    run: () => void,
  ): void {
    this.clearTimer(map, id);
    map.set(
      id,
      setTimeout(() => {
        map.delete(id);
        run();
      }, ms),
    );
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
      }, DIRECT_OFFER_TTL_MS),
    );
  }

  /** Receiver consent. */
  async accept(transferId: string): Promise<void> {
    const incoming = this.incoming.get(transferId);
    if (!incoming || incoming.record.state !== "waiting") return;
    const busy = this.activeIncoming.get(incoming.peerId);
    if (busy && busy !== transferId) {
      this.declineIncoming(incoming, "busy");
      return;
    }
    this.activeIncoming.set(incoming.peerId, transferId);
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
      this.sendCancel(outgoing.peerId, outgoing.record.conversationId, outgoing.record.id, reason);
    }
    // A batch with nothing left to send takes its question back.
    for (const [batchId, batch] of this.sentBatches) {
      if (!batch.ids.every((id) => this.outgoing.get(id)?.record.state !== "offering")) continue;
      this.sentBatches.delete(batchId);
      this.clearTimer(this.offerTimers, batchId);
      if (notify && this.transport.isOpen(batch.peerId)) {
        this.sendCancel(batch.peerId, outgoing.record.conversationId, batchId, reason);
      }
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
      case "file-batch":
        void this.handleBatch(peerId, frame);
        break;
      case "file-batch-reply":
        this.handleBatchReply(peerId, frame);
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
        this.forgetFromBatches(peerId, frame.id);
        const incoming = this.incoming.get(frame.id);
        // A cancel that crossed the last piece on the way does not take back a received file.
        if (incoming && incoming.peerId === peerId && incoming.record.state !== "complete") {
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
    const agreed = this.claimExpected(peerId, frame);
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
    if (this.incoming.has(frame.id) || this.activeIncoming.has(peerId)) {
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
    // Taken before the await, so two offers cannot both get the turn.
    this.activeIncoming.set(peerId, record.id);
    try {
      await this.storage.putFile(record);
    } catch (error) {
      this.activeIncoming.delete(peerId);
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
    this.armOfferTimer(record.id);
    if (record.expiresAt !== undefined) this.events.onExpiry?.(record.expiresAt);
    if (agreed) {
      await this.accept(record.id);
      return;
    }
    this.events.onOffer?.(record, peerId);
    this.emitChange();
  }

  /** Why this device cannot take a file of this size, if it cannot. */
  private async refusal(size: number, alreadySpoken = 0): Promise<string | undefined> {
    if (size > this.maxReceiveBytes) return `too large (limit ${formatBytes(this.maxReceiveBytes)} on that device)`;
    if (!this.store || size <= this.memoryBytes) return undefined;
    const free = await this.store.freeBytes();
    return free !== undefined && size + alreadySpoken > free ? "not enough space" : undefined;
  }

  private sendCancel(peerId: string, conversationId: string, id: string, reason: string): void {
    this.sendControl(peerId, {
      v: 1,
      kind: "file-cancel",
      room: this.room,
      conversationId,
      sender: this.profile.id,
      id,
      ts: this.now(),
      reason,
    });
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
      const id = this.activeIncoming.get(peerId);
      const active = id ? this.incoming.get(id) : undefined;
      if (active && active.record.state === "receiving") {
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
    let blob: Blob | { size: number };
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
    if (!record.onDisk) record.blob = blob as Blob;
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
      this.releaseIncoming(record.id);
      this.sendComplete(peerId, record, false, "storage");
      this.emitChange();
      return;
    }
    // Free the turn first: the sender offers the next file on hearing this.
    this.releaseIncoming(record.id);
    this.sendComplete(peerId, record, true, "");
    this.events.onComplete?.(record);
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
    const outgoing = this.outgoing.get(id);
    if (!outgoing) return;
    // A pump waiting for progress must notice that the transfer is over.
    outgoing.wake?.();
    // The record and source stay for manual retry; only the turn is given up.
    if (this.activeOutgoing.get(outgoing.peerId) !== id) return;
    this.activeOutgoing.delete(outgoing.peerId);
    this.startNext(outgoing.peerId);
  }

  private releaseIncoming(id: string): void {
    const incoming = this.incoming.get(id);
    // Drop buffered chunks promptly; the metadata record stays readable.
    if (incoming && incoming.record.state !== "complete") void incoming.sink.abort();
    if (incoming && this.activeIncoming.get(incoming.peerId) === id) this.activeIncoming.delete(incoming.peerId);
  }

  private clearTimer(map: Map<string, ReturnType<typeof setTimeout>>, id: string): void {
    const timer = map.get(id);
    if (timer) clearTimeout(timer);
    map.delete(id);
  }

  /** Cancel in-memory transfers for a conversation; storage is cleared by
   * the data-controls layer in the same operation. */
  async cancelForConversation(conversationId: string): Promise<void> {
    for (const batch of [...this.asked.values()]) {
      if (batch.conversationId === conversationId) this.declineBatch(batch.id, "history cleared");
    }
    for (const [batchId, batch] of this.expected) {
      if (batch.conversationId === conversationId) this.expected.delete(batchId);
    }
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
    for (const batch of [...this.asked.values()]) this.declineBatch(batch.id, "history cleared");
    this.expected.clear();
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
    for (const [batchId, batch] of this.asked) {
      if (batch.peerId !== peerId) continue;
      this.asked.delete(batchId);
      this.clearTimer(this.offerTimers, batchId);
      this.emitChange();
    }
    for (const [batchId, batch] of this.expected) {
      if (batch.peerId === peerId) this.expected.delete(batchId);
    }
    for (const [batchId, batch] of this.sentBatches) {
      if (batch.peerId !== peerId) continue;
      this.sentBatches.delete(batchId);
      this.clearTimer(this.offerTimers, batchId);
    }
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
    this.queues.clear();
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