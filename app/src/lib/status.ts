// Room-scoped photo statuses (plan §9 Phase 5).
//
// One photo + optional caption per peer, published directly to connected
// room peers. Late peers may request the author's unexpired status only
// while the author is online. Expiry is 24 h from server-relative publish
// time; expired blobs are removed on receive/view/resume/cleanup.

import { paceAfter, SendPacer, yieldTask } from "./progress.ts";
import type { Profile } from "./profile.ts";
import { randomId } from "./profile.ts";
import type { ChatStorage, StatusRecord } from "./storage.ts";
import {
  CHUNK_BYTES,
  STATUS_CAPTION_MAX,
  STATUS_CLOCK_SKEW_MS,
  STATUS_MAX_BYTES,
  STATUS_TTL_MS,
  decodeChunk,
  decodeFrame,
  encodeChunk,
  encodeFrame,
  expectedChunks,
  sha256Hex,
  type StatusFrame,
  type StatusOfferFrame,
} from "./wire.ts";
import { compressStatusImage, type CompressedStatusImage } from "./status-image.ts";

export interface StatusTransport {
  isOpen(peerId: string): boolean;
  send(peerId: string, data: string | ArrayBuffer): boolean;
  bufferedAmount(peerId: string): number;
  waitForDrain(peerId: string, highWater?: number): Promise<void>;
  maxMessageSize(peerId: string): number;
  peerIdForProfile(profileId: string): string | undefined;
  peerProfileId(peerId: string): string | undefined;
  peerInfo(profileId: string): { nick: string; avatar: string } | undefined;
}

export interface StatusEvents {
  onChange?: () => void;
  onStatus?: (status: StatusRecord) => void;
  onExpired?: (authorId: string) => void;
  onStorageError?: (operation: string, error: unknown) => void;
  onNotice?: (text: string) => void;
}

export interface StatusManagerOptions {
  storage: ChatStorage;
  profile: Profile;
  room: string;
  transport: StatusTransport;
  /** Current room peer profile ids (excluding self). */
  peers: () => string[];
  events?: StatusEvents;
  now?: () => number;
  yield?: () => Promise<void>;
  compress?: (file: File) => Promise<CompressedStatusImage>;
}

interface IncomingStatus {
  offer: StatusOfferFrame;
  chunks: Uint8Array<ArrayBuffer>[];
  receivedBytes: number;
  expectedIndex: number;
}

const HIGH_WATER = 128 * 1024;
const defaultYield = yieldTask;

export function validCaption(caption: unknown): caption is string {
  return typeof caption === "string" && [...caption.trim()].length <= STATUS_CAPTION_MAX;
}

export class StatusManager {
  private readonly storage: ChatStorage;
  profile: Profile;
  room: string;
  private readonly transport: StatusTransport;
  private readonly peers: () => string[];
  private readonly events: StatusEvents;
  private readonly now: () => number;
  private readonly yield: () => Promise<void>;
  private readonly compress: (file: File) => Promise<CompressedStatusImage>;

  private statuses = new Map<string, StatusRecord>();
  private incoming = new Map<string, IncomingStatus>();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: StatusManagerOptions) {
    this.storage = options.storage;
    this.profile = options.profile;
    this.room = options.room;
    this.transport = options.transport;
    this.peers = options.peers;
    this.events = options.events ?? {};
    this.now = options.now ?? (() => Date.now());
    this.yield = options.yield ?? defaultYield;
    this.compress = options.compress ?? compressStatusImage;
  }

  async init(): Promise<void> {
    const stored = await this.storage.listStatuses();
    for (const status of stored) {
      if (this.isExpired(status)) {
        await this.storage.deleteStatus(status.authorId);
        continue;
      }
      this.statuses.set(status.authorId, status);
    }
    this.cleanupTimer = setInterval(() => void this.cleanupExpired(), 30_000);
    this.emitChange();
  }

  dispose(): void {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    this.cleanupTimer = null;
  }

  private isExpired(status: StatusRecord): boolean {
    const now = this.now();
    return (
      status.expiresAt <= now ||
      status.publishedAt > now + STATUS_CLOCK_SKEW_MS ||
      status.expiresAt > status.publishedAt + STATUS_TTL_MS + STATUS_CLOCK_SKEW_MS
    );
  }

  list(room = this.room): StatusRecord[] {
    return [...this.statuses.values()]
      .filter((status) => status.room === room && !this.isExpired(status))
      .sort((a, b) => (a.authorId === this.profile.id ? -1 : b.authorId === this.profile.id ? 1 : b.publishedAt - a.publishedAt));
  }

  get(authorId: string): StatusRecord | undefined {
    const status = this.statuses.get(authorId);
    if (!status || this.isExpired(status)) return undefined;
    return status;
  }

  get mine(): StatusRecord | undefined {
    return this.get(this.profile.id);
  }

  async cleanupExpired(): Promise<string[]> {
    const removed: string[] = [];
    for (const status of [...this.statuses.values()]) {
      if (!this.isExpired(status)) continue;
      this.statuses.delete(status.authorId);
      await this.storage.deleteStatus(status.authorId);
      removed.push(status.authorId);
      this.events.onExpired?.(status.authorId);
    }
    if (removed.length > 0) this.emitChange();
    return removed;
  }

  async publish(file: File, caption: string): Promise<StatusRecord> {
    if (!validCaption(caption)) throw new Error("caption must be ≤120 characters");
    const compressed = await this.compress(file);
    const now = this.now();
    const record: StatusRecord = {
      id: randomId(),
      authorId: this.profile.id,
      authorNick: this.profile.nick,
      authorAvatar: this.profile.avatar,
      room: this.room,
      caption: caption.trim(),
      mime: compressed.mime,
      width: compressed.width,
      height: compressed.height,
      size: compressed.blob.size,
      sha256: await sha256Hex(await compressed.blob.arrayBuffer()),
      blob: compressed.blob,
      publishedAt: now,
      expiresAt: now + STATUS_TTL_MS,
      receivedAt: now,
    };
    if (record.size > STATUS_MAX_BYTES) throw new Error("compressed status exceeds 1 MiB");
    try {
      await this.storage.putStatus(record);
    } catch (error) {
      this.events.onStorageError?.("putStatus", error);
      throw new Error("could not store status");
    }
    this.statuses.set(this.profile.id, record);
    this.emitChange();
    await this.broadcast(record);
    return record;
  }

  private offerFor(record: StatusRecord, chunkSize: number): StatusOfferFrame {
    return {
      v: 1,
      kind: "status-offer",
      room: this.room,
      conversationId: "",
      sender: record.authorId,
      via: record.authorId,
      id: record.id,
      ts: record.publishedAt,
      authorId: record.authorId,
      authorNick: record.authorNick,
      authorAvatar: record.authorAvatar,
      caption: record.caption,
      mime: record.mime,
      width: record.width,
      height: record.height,
      size: record.size,
      chunkSize,
      totalChunks: expectedChunks(record.size, chunkSize),
      sha256: record.sha256,
      publishedAt: record.publishedAt,
      expiresAt: record.expiresAt,
    };
  }

  private async broadcast(record: StatusRecord): Promise<void> {
    for (const profileId of this.peers()) {
      if (profileId === this.profile.id) continue;
      await this.sendTo(profileId, record);
    }
  }

  private async sendTo(profileId: string, record: StatusRecord): Promise<void> {
    const peerId = this.transport.peerIdForProfile(profileId);
    if (!peerId || !this.transport.isOpen(peerId)) return;
    const negotiated = this.transport.maxMessageSize(peerId);
    if (negotiated > 0 && negotiated <= 256) return;
    const chunkSize =
      negotiated > 0 ? Math.max(1, Math.min(CHUNK_BYTES, negotiated - 64)) : CHUNK_BYTES;
    const offer = this.offerFor(record, chunkSize);
    if (!this.transport.send(peerId, encodeFrame(offer))) return;
    const bytes = new Uint8Array(await record.blob.arrayBuffer());
    let index = 0;
    const pacer = new SendPacer(() => this.now());
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      if (!this.transport.isOpen(peerId)) return;
      if (this.transport.bufferedAmount(peerId) > HIGH_WATER) {
        await this.transport.waitForDrain(peerId, HIGH_WATER);
      }
      const payload = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
      if (!this.transport.send(peerId, encodeChunk({ transferId: record.id, conversationId: "status", index }, payload))) {
        return;
      }
      index += 1;
      await paceAfter(pacer, payload.length, this.yield);
    }
    this.transport.send(
      peerId,
      encodeFrame({
        v: 1,
        kind: "status-end",
        room: this.room,
        conversationId: "",
        sender: record.authorId,
        via: record.authorId,
        id: record.id,
        ts: this.now(),
        authorId: record.authorId,
        sha256: record.sha256,
        totalBytes: record.size,
        totalChunks: index,
      }),
    );
  }

  /** Ask every connected room peer for their current status. */
  requestStatuses(): void {
    for (const profileId of this.peers()) {
      if (profileId === this.profile.id) continue;
      this.requestFrom(profileId);
    }
  }

  requestFrom(profileId: string): void {
    const peerId = this.transport.peerIdForProfile(profileId);
    if (!peerId || !this.transport.isOpen(peerId)) return;
    this.transport.send(
      peerId,
      encodeFrame({
        v: 1,
        kind: "status-request",
        room: this.room,
        conversationId: "",
        sender: this.profile.id,
        via: this.profile.id,
        id: randomId(),
        ts: this.now(),
      }),
    );
  }

  receive(peerId: string, data: string | ArrayBuffer): void {
    if (typeof data !== "string") {
      this.handleChunk(peerId, data);
      return;
    }
    const decoded = decodeFrame(data);
    if (!decoded || !decoded.kind.startsWith("status-")) return;
    const frame = decoded as StatusFrame;
    if (frame.room !== this.room) return;
    const peerProfileId = this.transport.peerProfileId(peerId);
    if (!peerProfileId || frame.via !== peerProfileId) {
      this.events.onNotice?.("dropped status frame with bad sender binding");
      return;
    }
    if (frame.kind === "status-request") {
      if (frame.sender !== peerProfileId) return;
      const mine = this.mine;
      if (mine) void this.sendTo(frame.sender, mine);
      return;
    }
    if (frame.authorId !== frame.sender) return;
    if (frame.kind === "status-offer") this.handleOffer(peerId, frame);
    else if (frame.kind === "status-end") void this.handleEnd(peerId, frame);
  }

  private handleOffer(peerId: string, frame: StatusOfferFrame): void {
    if (frame.authorId === this.profile.id) return; // our own post echoed back
    const now = this.now();
    if (frame.publishedAt > now + STATUS_CLOCK_SKEW_MS) {
      this.events.onNotice?.("rejected future-dated status");
      return;
    }
    if (frame.expiresAt <= now) return;
    if (frame.expiresAt > frame.publishedAt + STATUS_TTL_MS + STATUS_CLOCK_SKEW_MS) {
      this.events.onNotice?.("rejected status with invalid expiry");
      return;
    }
    const existing = this.statuses.get(frame.authorId);
    if (existing && existing.publishedAt > frame.publishedAt) return; // stale replacement
    if (this.incoming.has(frame.id)) return;
    this.incoming.set(frame.id, {
      offer: frame,
      chunks: [],
      receivedBytes: 0,
      expectedIndex: 0,
    });
    void peerId;
  }

  private handleChunk(peerId: string, data: ArrayBuffer): void {
    const decoded = decodeChunk(data);
    if (!decoded) return;
    const { header, payload } = decoded;
    const incoming = this.incoming.get(header.transferId);
    if (!incoming) return;
    if (this.transport.peerProfileId(peerId) !== incoming.offer.authorId) return;
    if (header.conversationId !== "status") return;
    if (header.index !== incoming.expectedIndex) {
      this.incoming.delete(header.transferId);
      this.events.onNotice?.("dropped out-of-order status chunk");
      return;
    }
    const expectedLength =
      header.index === incoming.offer.totalChunks - 1
        ? incoming.offer.size - incoming.offer.chunkSize * header.index
        : incoming.offer.chunkSize;
    if (payload.length !== expectedLength || payload.length > CHUNK_BYTES) {
      this.incoming.delete(header.transferId);
      this.events.onNotice?.("dropped malformed status chunk");
      return;
    }
    incoming.chunks.push(new Uint8Array(payload));
    incoming.receivedBytes += payload.length;
    incoming.expectedIndex += 1;
  }

  private async handleEnd(
    peerId: string,
    frame: Extract<StatusFrame, { kind: "status-end" }>,
  ): Promise<void> {
    const incoming = this.incoming.get(frame.id);
    if (!incoming) return;
    if (this.transport.peerProfileId(peerId) !== incoming.offer.authorId) return;
    this.incoming.delete(frame.id);
    const offer = incoming.offer;
    if (
      frame.totalBytes !== offer.size ||
      frame.totalChunks !== offer.totalChunks ||
      frame.sha256 !== offer.sha256 ||
      incoming.receivedBytes !== offer.size ||
      incoming.expectedIndex !== offer.totalChunks
    ) {
      this.events.onNotice?.("dropped incomplete status");
      return;
    }
    try {
      const blob = new Blob(incoming.chunks, { type: offer.mime });
      const actual = await sha256Hex(await blob.arrayBuffer());
      if (actual !== offer.sha256) {
        this.events.onNotice?.("dropped status with bad integrity");
        return;
      }
      const record: StatusRecord = {
        id: offer.id,
        authorId: offer.authorId,
        authorNick: offer.authorNick,
        authorAvatar: offer.authorAvatar,
        room: offer.room,
        caption: offer.caption,
        mime: offer.mime,
        width: offer.width,
        height: offer.height,
        size: offer.size,
        sha256: offer.sha256,
        blob,
        publishedAt: offer.publishedAt,
        expiresAt: offer.expiresAt,
        receivedAt: this.now(),
      };
      if (this.isExpired(record)) return;
      await this.storage.putStatus(record);
      this.statuses.set(record.authorId, record);
      this.events.onStatus?.(record);
      this.emitChange();
    } catch (error) {
      this.events.onStorageError?.("putStatus", error);
    }
  }

  private emitChange(): void {
    this.events.onChange?.();
  }
}