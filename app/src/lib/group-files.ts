// Group file transfer through the creator host (plan §9 4.3).
//
// Author → host → accepting members. The host keeps a bounded queue per
// recipient; a slow/declining recipient is failed independently and never
// blocks the other recipients or group text. No bytes are sent to a member
// before that member accepts.

import type { Profile } from "./profile.ts";
import { randomId } from "./profile.ts";
import type { ChatStorage, FileRecord, GroupRecord } from "./storage.ts";
import { paceAfter, ProgressThrottle, SendPacer, yieldTask } from "./progress.ts";
import {
  CHUNK_BYTES,
  MAX_FILE_BYTES,
  OFFER_TTL_MS,
  decodeChunk,
  decodeFrame,
  encodeChunk,
  encodeFrame,
  expectedChunks,
  safeFileType,
  sanitizeFileName,
  sha256Hex,
  validOfferShape,
  validSha256,
  type Frame,
  type GroupFileAcceptFrame,
  type GroupFileCancelFrame,
  type GroupFileCompleteFrame,
  type GroupFileDeclineFrame,
  type GroupFileEndFrame,
  type GroupFileOfferFrame,
  type GroupFrame,
} from "./wire.ts";
import type { FileSource, FileTransport } from "./files.ts";

export const RELAY_QUEUE_MAX = 4 * 1024 * 1024;
/** Keep text/control frames from queueing behind a large file burst. */
export const GROUP_FILE_HIGH_WATER = 128 * 1024;
const PROGRESS_EVERY = 32;

type RecipientState = "pending" | "accepted" | "declined" | "complete" | "failed";

interface RecipientSend {
  state: RecipientState;
  offset: number;
  nextIndex: number;
  pumping: boolean;
  queue: Uint8Array[];
  queuedBytes: number;
  endPending: boolean;
  endSent: boolean;
}

interface Outgoing {
  record: FileRecord;
  groupId: string;
  source: FileSource;
  blob?: Blob;
  recipients: Map<string, RecipientSend>;
  /** Member-author single stream to the host. */
  offset: number;
  nextIndex: number;
  pumping: boolean;
  cancelled: boolean;
}

interface Relay {
  record: FileRecord;
  groupId: string;
  authorId: string;
  authorPeerId: string;
  recipients: Map<string, RecipientSend>;
  nextIndex: number;
  receivedBytes: number;
}

interface Incoming {
  record: FileRecord;
  groupId: string;
  authorId: string;
  peerId: string;
  chunks: Uint8Array<ArrayBuffer>[];
  receivedBytes: number;
  expectedIndex: number;
  writeChain: Promise<void>;
}

export interface GroupFileTransport extends FileTransport {
  peerIdForProfile(profileId: string): string | undefined;
  peerProfileId(peerId: string): string | undefined;
}

export interface GroupFileEvents {
  onChange?: () => void;
  onOffer?: (file: FileRecord, groupId: string, authorId: string) => void;
  onComplete?: (file: FileRecord) => void;
  onStorageError?: (operation: string, error: unknown) => void;
  onNotice?: (text: string) => void;
}

export interface GroupFileOptions {
  storage: ChatStorage;
  profile: Profile;
  room: string;
  transport: GroupFileTransport;
  getGroup: (groupId: string) => GroupRecord | undefined;
  events?: GroupFileEvents;
  now?: () => number;
  stallMs?: number;
  yield?: () => Promise<void>;
}

const defaultYield = yieldTask;

function recipient(state: RecipientState = "pending"): RecipientSend {
  return { state, offset: 0, nextIndex: 0, pumping: false, queue: [], queuedBytes: 0, endPending: false, endSent: false };
}

export class GroupFileManager {
  private readonly storage: ChatStorage;
  profile: Profile;
  room: string;
  private readonly transport: GroupFileTransport;
  private readonly getGroup: (groupId: string) => GroupRecord | undefined;
  private readonly events: GroupFileEvents;
  private readonly now: () => number;
  private readonly stallMs: number;
  private readonly yield: () => Promise<void>;
  /** Coalesces per-chunk progress refreshes (see progress.ts). */
  private readonly progressTick = new ProgressThrottle(() => this.now());

  private outgoing = new Map<string, Outgoing>();
  private relays = new Map<string, Relay>();
  private incoming = new Map<string, Incoming>();
  private activeOutgoing: string | null = null;
  private offerTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private stallTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(options: GroupFileOptions) {
    this.storage = options.storage;
    this.profile = options.profile;
    this.room = options.room;
    this.transport = options.transport;
    this.getGroup = options.getGroup;
    this.events = options.events ?? {};
    this.now = options.now ?? (() => Date.now());
    this.stallMs = options.stallMs ?? 30_000;
    this.yield = options.yield ?? defaultYield;
  }

  get activeOutgoingId(): string | null {
    return this.activeOutgoing;
  }

  record(id: string): FileRecord | undefined {
    return (
      this.outgoing.get(id)?.record ??
      this.relays.get(id)?.record ??
      this.incoming.get(id)?.record
    );
  }

  private isHost(group: GroupRecord): boolean {
    return group.hostId === this.profile.id;
  }

  private isMember(group: GroupRecord, profileId: string): boolean {
    return group.members.some((m) => m.profileId === profileId);
  }

  private async persist(record: FileRecord): Promise<void> {
    try {
      await this.storage.putFile(record);
    } catch (error) {
      this.events.onStorageError?.("putFile", error);
    }
  }

  private sendToProfile(profileId: string, frame: Frame): boolean {
    const peerId = this.transport.peerIdForProfile(profileId);
    if (!peerId || !this.transport.isOpen(peerId)) return false;
    return this.transport.send(peerId, encodeFrame(frame));
  }

  /** Recipient-originated frames go to the host, which relays to the author. */
  private sendToHostOrAuthor(group: GroupRecord, frame: Frame): boolean {
    return this.isHost(group)
      ? this.sendToProfile((frame as { authorId: string }).authorId, frame)
      : this.sendToProfile(group.hostId, frame);
  }

  private sendToPeer(peerId: string, frame: Frame): boolean {
    if (!this.transport.isOpen(peerId)) return false;
    return this.transport.send(peerId, encodeFrame(frame));
  }

  private sendBinary(peerId: string, data: ArrayBuffer): boolean {
    if (!this.transport.isOpen(peerId)) return false;
    return this.transport.send(peerId, data);
  }

  async sendFile(
    groupId: string,
    source: FileSource,
    blob?: Blob,
  ): Promise<FileRecord> {
    const group = this.getGroup(groupId);
    if (!group) throw new Error("unknown group");
    if (group.state !== "active") throw new Error("group is unavailable");
    if (this.activeOutgoing) throw new Error("another outgoing group transfer is active");
    if (!Number.isSafeInteger(source.size) || source.size < 0 || source.size > MAX_FILE_BYTES) {
      throw new Error("file exceeds the 25 MiB limit");
    }
    const negotiated = this.transport.maxMessageSize(this.transport.peerIdForProfile(group.hostId) ?? "");
    if (negotiated > 0 && negotiated <= 256) throw new Error("channel message limit too small");
    const chunkSize = negotiated > 0 ? Math.max(1, Math.min(CHUNK_BYTES, negotiated - 64)) : CHUNK_BYTES;
    const totalChunks = expectedChunks(source.size, chunkSize);
    const sha256 = await sha256Hex(await source.arrayBuffer());
    const now = this.now();
    const recipients = new Map<string, RecipientSend>();
    const groupRecipients: FileRecord["groupRecipients"] = {};
    for (const member of group.members) {
      if (member.profileId === this.profile.id) continue;
      recipients.set(member.profileId, recipient());
      groupRecipients[member.profileId] = "pending";
    }
    const record: FileRecord = {
      id: randomId(),
      conversationId: groupId,
      direction: "out",
      authorId: this.profile.id,
      name: sanitizeFileName(source.name),
      size: source.size,
      type: safeFileType(source.type),
      sha256,
      chunkSize,
      totalChunks,
      state: "offering",
      progress: 0,
      groupRecipients,
      createdAt: now,
      updatedAt: now,
    };
    await this.persist(record);
    const outgoing: Outgoing = {
      record,
      groupId,
      source,
      blob,
      recipients,
      offset: 0,
      nextIndex: 0,
      pumping: false,
      cancelled: false,
    };
    this.outgoing.set(record.id, outgoing);
    this.activeOutgoing = record.id;

    const offer: GroupFileOfferFrame = {
      v: 1,
      kind: "group-file-offer",
      room: this.room,
      conversationId: groupId,
      sender: this.profile.id,
      via: this.profile.id,
      id: record.id,
      ts: now,
      authorId: this.profile.id,
      name: record.name,
      size: record.size,
      fileType: record.type,
      sha256,
      chunkSize,
      totalChunks,
    };
    if (this.isHost(group)) {
      for (const member of group.members) {
        if (member.profileId === this.profile.id) continue;
        const peerId = this.transport.peerIdForProfile(member.profileId);
        if (peerId && this.transport.isOpen(peerId)) {
          this.sendToProfile(member.profileId, offer);
        } else {
          recipients.get(member.profileId)!.state = "failed";
          record.groupRecipients![member.profileId] = "failed";
        }
      }
      record.state = "offering";
      await this.persist(record);
    } else {
      const hostPeer = this.transport.peerIdForProfile(group.hostId);
      if (!hostPeer || !this.transport.isOpen(hostPeer)) {
        record.state = "failed";
        record.error = "host offline";
        await this.persist(record);
        this.activeOutgoing = null;
        throw new Error("host is offline");
      }
      this.sendToProfile(group.hostId, offer);
      record.state = "sending";
      await this.persist(record);
      void this.pumpMemberAuthor(outgoing);
    }
    this.armOfferTimer(record.id);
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
          void this.cancelOutgoing(outgoing, "offer expired");
          return;
        }
        const incoming = this.incoming.get(id);
        if (incoming && incoming.record.state === "waiting") {
          void this.decline(id, "expired");
        }
      }, OFFER_TTL_MS),
    );
  }

  private async pumpMemberAuthor(outgoing: Outgoing): Promise<void> {
    if (outgoing.pumping) return;
    outgoing.pumping = true;
    const pacer = new SendPacer(() => this.now());
    try {
      const group = this.getGroup(outgoing.groupId);
      const hostPeer = group ? this.transport.peerIdForProfile(group.hostId) : undefined;
      if (!group || !hostPeer) throw new Error("host offline");
      while (!outgoing.cancelled && outgoing.offset < outgoing.record.size) {
        if (!this.transport.isOpen(hostPeer)) throw new Error("disconnected");
        if (this.transport.bufferedAmount(hostPeer) > GROUP_FILE_HIGH_WATER) {
          await this.transport.waitForDrain(hostPeer, GROUP_FILE_HIGH_WATER);
          continue;
        }
        const start = outgoing.offset;
        const end = Math.min(start + outgoing.record.chunkSize, outgoing.record.size);
        const payload = new Uint8Array(await outgoing.source.slice(start, end).arrayBuffer());
        if (payload.length !== end - start) throw new Error("short file read");
        if (!this.sendBinary(hostPeer, encodeChunk({ transferId: outgoing.record.id, conversationId: outgoing.groupId, index: outgoing.nextIndex }, payload))) {
          throw new Error("disconnected");
        }
        outgoing.offset = end;
        outgoing.nextIndex += 1;
        outgoing.record.progress = end;
        outgoing.record.updatedAt = this.now();
        if (outgoing.nextIndex % PROGRESS_EVERY === 0 || outgoing.offset >= outgoing.record.size) {
          await this.persist(outgoing.record);
        }
        if (this.progressTick.ready(outgoing.offset >= outgoing.record.size)) this.emitChange();
        await paceAfter(pacer, payload.length, this.yield);
      }
      if (outgoing.cancelled) return;
      this.sendToPeer(hostPeer, {
        v: 1,
        kind: "group-file-end",
        room: this.room,
        conversationId: outgoing.groupId,
        sender: this.profile.id,
        via: this.profile.id,
        id: outgoing.record.id,
        ts: this.now(),
        authorId: this.profile.id,
        totalBytes: outgoing.record.size,
        totalChunks: outgoing.record.totalChunks,
        sha256: outgoing.record.sha256,
      });
      outgoing.record.state = "waiting";
      await this.persist(outgoing.record);
      this.emitChange();
    } catch (error) {
      await this.failOutgoing(outgoing, error instanceof Error ? error.message : String(error));
    } finally {
      outgoing.pumping = false;
    }
  }

  private async pumpHostRecipient(outgoing: Outgoing, profileId: string): Promise<void> {
    const state = outgoing.recipients.get(profileId);
    const peerId = this.transport.peerIdForProfile(profileId);
    if (!state || !peerId || state.pumping || state.state !== "accepted") return;
    state.pumping = true;
    const pacer = new SendPacer(() => this.now());
    try {
      while (!outgoing.cancelled && state.state === "accepted" && state.offset < outgoing.record.size) {
        if (!this.transport.isOpen(peerId)) throw new Error("disconnected");
        if (this.transport.bufferedAmount(peerId) > GROUP_FILE_HIGH_WATER) {
          await this.transport.waitForDrain(peerId, GROUP_FILE_HIGH_WATER);
          continue;
        }
        const start = state.offset;
        const end = Math.min(start + outgoing.record.chunkSize, outgoing.record.size);
        const payload = new Uint8Array(await outgoing.source.slice(start, end).arrayBuffer());
        if (!this.sendBinary(peerId, encodeChunk({ transferId: outgoing.record.id, conversationId: outgoing.groupId, index: state.nextIndex }, payload))) {
          throw new Error("disconnected");
        }
        state.offset = end;
        state.nextIndex += 1;
        const accepted = [...outgoing.recipients.values()].filter(
          (r) => r.state === "accepted" || r.state === "complete",
        );
        if (accepted.length > 0) {
          outgoing.record.progress = Math.min(...accepted.map((r) => r.offset));
        }
        await paceAfter(pacer, payload.length, this.yield);
      }
      if (outgoing.cancelled || state.state !== "accepted") return;
      this.sendToPeer(peerId, {
        v: 1,
        kind: "group-file-end",
        room: this.room,
        conversationId: outgoing.groupId,
        sender: this.profile.id,
        via: this.profile.id,
        id: outgoing.record.id,
        ts: this.now(),
        authorId: this.profile.id,
        totalBytes: outgoing.record.size,
        totalChunks: outgoing.record.totalChunks,
        sha256: outgoing.record.sha256,
      });
      state.endSent = true;
    } catch {
      state.state = "failed";
      outgoing.record.groupRecipients![profileId] = "failed";
      await this.persist(outgoing.record);
      this.emitChange();
    } finally {
      state.pumping = false;
    }
  }

  private async cancelOutgoing(outgoing: Outgoing, reason: string): Promise<void> {
    if (outgoing.cancelled) return;
    outgoing.cancelled = true;
    this.clearTimer(this.offerTimers, outgoing.record.id);
    outgoing.record.state = "cancelled";
    outgoing.record.error = reason;
    outgoing.record.updatedAt = this.now();
    for (const [profileId, state] of outgoing.recipients) {
      if (state.state === "complete" || state.state === "declined") continue;
      state.state = "failed";
      outgoing.record.groupRecipients![profileId] = "failed";
    }
    const group = this.getGroup(outgoing.groupId);
    if (group && !this.isHost(group)) {
      // Member author: the host owns fanout, so cancel through it.
      this.sendToProfile(group.hostId, {
        v: 1,
        kind: "group-file-cancel",
        room: this.room,
        conversationId: outgoing.groupId,
        sender: this.profile.id,
        via: this.profile.id,
        id: outgoing.record.id,
        ts: this.now(),
        authorId: this.profile.id,
        recipientId: this.profile.id,
        reason,
      });
    } else {
      for (const [profileId, state] of outgoing.recipients) {
        if (state.state === "complete" || state.state === "declined") continue;
        const peerId = this.transport.peerIdForProfile(profileId);
        if (peerId && this.transport.isOpen(peerId)) {
          this.sendToPeer(peerId, {
            v: 1,
            kind: "group-file-cancel",
            room: this.room,
            conversationId: outgoing.groupId,
            sender: this.profile.id,
            via: this.profile.id,
            id: outgoing.record.id,
            ts: this.now(),
            authorId: this.profile.id,
            recipientId: profileId,
            reason,
          });
        }
      }
    }
    await this.persist(outgoing.record);
    if (this.activeOutgoing === outgoing.record.id) this.activeOutgoing = null;
    this.emitChange();
  }

  private async failOutgoing(outgoing: Outgoing, reason: string): Promise<void> {
    if (outgoing.cancelled) return;
    outgoing.cancelled = true;
    this.clearTimer(this.offerTimers, outgoing.record.id);
    outgoing.record.state = reason === "disconnected" ? "interrupted" : "failed";
    outgoing.record.error = reason;
    outgoing.record.updatedAt = this.now();
    await this.persist(outgoing.record);
    if (this.activeOutgoing === outgoing.record.id) this.activeOutgoing = null;
    this.emitChange();
  }

  async accept(transferId: string): Promise<void> {
    const incoming = this.incoming.get(transferId);
    if (!incoming || incoming.record.state !== "waiting") return;
    incoming.record.state = "receiving";
    incoming.record.updatedAt = this.now();
    await this.persist(incoming.record);
    this.sendToHostOrAuthor(this.getGroup(incoming.groupId)!, {
      v: 1,
      kind: "group-file-accept",
      room: this.room,
      conversationId: incoming.groupId,
      sender: this.profile.id,
      via: this.profile.id,
      id: transferId,
      ts: this.now(),
      authorId: incoming.authorId,
      recipientId: this.profile.id,
    });
    this.clearTimer(this.offerTimers, transferId);
    this.armStallTimer(transferId);
    // If the host is relaying, queued chunks for this recipient can flow now.
    const relay = this.relays.get(transferId);
    const relayRecipient = relay?.recipients.get(this.profile.id);
    if (relay && relayRecipient) {
      relayRecipient.state = "accepted";
      void this.drainHostIncoming(relay);
    }
    this.emitChange();
  }

  async decline(transferId: string, reason = "declined"): Promise<void> {
    const incoming = this.incoming.get(transferId);
    if (!incoming || incoming.record.state !== "waiting") return;
    incoming.record.state = "declined";
    incoming.record.error = reason;
    incoming.record.updatedAt = this.now();
    await this.persist(incoming.record);
    this.sendToHostOrAuthor(this.getGroup(incoming.groupId)!, {
      v: 1,
      kind: "group-file-decline",
      room: this.room,
      conversationId: incoming.groupId,
      sender: this.profile.id,
      via: this.profile.id,
      id: transferId,
      ts: this.now(),
      authorId: incoming.authorId,
      recipientId: this.profile.id,
      reason,
    });
    this.clearTimer(this.offerTimers, transferId);
    this.releaseIncoming(transferId);
    this.emitChange();
  }

  async cancel(transferId: string, reason = "cancelled"): Promise<void> {
    const outgoing = this.outgoing.get(transferId);
    if (outgoing) {
      await this.cancelOutgoing(outgoing, reason);
      return;
    }
    const incoming = this.incoming.get(transferId);
    if (incoming) {
      this.sendToHostOrAuthor(this.getGroup(incoming.groupId)!, {
        v: 1,
        kind: "group-file-cancel",
        room: this.room,
        conversationId: incoming.groupId,
        sender: this.profile.id,
        via: this.profile.id,
        id: transferId,
        ts: this.now(),
        authorId: incoming.authorId,
        recipientId: this.profile.id,
        reason,
      });
      this.clearTimer(this.stallTimers, transferId);
      incoming.record.state = "cancelled";
      incoming.record.error = reason;
      await this.persist(incoming.record);
      this.releaseIncoming(transferId);
      this.emitChange();
    }
  }

  async retry(transferId: string): Promise<FileRecord | undefined> {
    const outgoing = this.outgoing.get(transferId);
    if (!outgoing) return undefined;
    if (!["failed", "cancelled", "declined", "interrupted"].includes(outgoing.record.state)) return undefined;
    if (this.activeOutgoing) throw new Error("another outgoing group transfer is active");
    return this.sendFile(outgoing.groupId, outgoing.source, outgoing.blob);
  }

  private async drainHostIncoming(relay: Relay): Promise<void> {
    const state = relay.recipients.get(this.profile.id);
    const incoming = this.incoming.get(relay.record.id);
    if (!state || !incoming || state.state !== "accepted") return;
    while (state.queue.length > 0) {
      const chunk = state.queue.shift()!;
      state.queuedBytes -= chunk.length;
      void this.acceptChunk(incoming, chunk);
    }
    if (state.endPending && !state.endSent) {
      state.endSent = true;
      void this.finishIncoming(incoming);
    }
  }

  private async acceptChunk(incoming: Incoming, payload: Uint8Array): Promise<void> {
    const expectedLength =
      incoming.expectedIndex === incoming.record.totalChunks - 1
        ? incoming.record.size - incoming.record.chunkSize * incoming.expectedIndex
        : incoming.record.chunkSize;
    if (payload.length !== expectedLength || payload.length > CHUNK_BYTES) {
      await this.failIncoming(incoming, "malformed chunk length");
      return;
    }
    incoming.chunks.push(new Uint8Array(payload));
    incoming.receivedBytes += payload.length;
    incoming.expectedIndex += 1;
    incoming.record.progress = incoming.receivedBytes;
    incoming.record.updatedAt = this.now();
    if (
      incoming.expectedIndex % PROGRESS_EVERY === 0 ||
      incoming.expectedIndex >= incoming.record.totalChunks
    ) {
      await this.persist(incoming.record);
    }
    this.armStallTimer(incoming.record.id);
    if (this.progressTick.ready(incoming.expectedIndex >= incoming.record.totalChunks)) this.emitChange();
  }

  private async finishIncoming(incoming: Incoming): Promise<void> {
    const record = incoming.record;
    if (
      incoming.receivedBytes !== record.size ||
      incoming.expectedIndex !== record.totalChunks
    ) {
      await this.failIncoming(incoming, "incomplete transfer");
      this.sendComplete(incoming, false, "incomplete transfer");
      return;
    }
    try {
      const blob = new Blob(incoming.chunks, { type: record.type });
      const actual = await sha256Hex(await blob.arrayBuffer());
      if (actual !== record.sha256) {
        await this.failIncoming(incoming, "integrity check failed");
        this.sendComplete(incoming, false, "integrity check failed");
        return;
      }
      record.state = "complete";
      record.progress = record.size;
      record.blob = blob;
      record.error = undefined;
      record.updatedAt = this.now();
      await this.storage.putFile(record);
    } catch (error) {
      record.state = "failed";
      record.error = "storage";
      delete record.blob;
      await this.persist(record);
      this.events.onStorageError?.("putFile", error);
      this.sendComplete(incoming, false, "storage");
      this.releaseIncoming(record.id);
      this.emitChange();
      return;
    }
    this.sendComplete(incoming, true, "");
    this.events.onComplete?.(record);
    this.releaseIncoming(record.id);
    this.emitChange();
  }

  private sendComplete(incoming: Incoming, ok: boolean, error: string): void {
    const group = this.getGroup(incoming.groupId);
    if (!group) return;
    this.sendToHostOrAuthor(group, {
      v: 1,
      kind: "group-file-complete",
      room: this.room,
      conversationId: incoming.groupId,
      sender: this.profile.id,
      via: this.profile.id,
      id: incoming.record.id,
      ts: this.now(),
      authorId: incoming.authorId,
      recipientId: this.profile.id,
      ok,
      error,
    });
  }

  private async failIncoming(incoming: Incoming, reason: string): Promise<void> {
    this.clearTimer(this.stallTimers, incoming.record.id);
    this.clearTimer(this.offerTimers, incoming.record.id);
    incoming.record.state = reason === "disconnected" ? "interrupted" : "failed";
    incoming.record.error = reason;
    incoming.record.updatedAt = this.now();
    await this.persist(incoming.record);
    this.releaseIncoming(incoming.record.id);
    this.emitChange();
  }

  private armStallTimer(id: string): void {
    this.clearTimer(this.stallTimers, id);
    this.stallTimers.set(
      id,
      setTimeout(() => {
        this.stallTimers.delete(id);
        const incoming = this.incoming.get(id);
        if (incoming && incoming.record.state === "receiving") {
          void this.failIncoming(incoming, "stalled").then(() => this.sendComplete(incoming, false, "stalled"));
        }
      }, this.stallMs),
    );
  }

  private releaseIncoming(id: string): void {
    const incoming = this.incoming.get(id);
    // Keep the record for the session (retry/UI); drop only buffered bytes.
    if (incoming) incoming.chunks = [];
    this.clearTimer(this.stallTimers, id);
    this.clearTimer(this.offerTimers, id);
  }

  private clearTimer(map: Map<string, ReturnType<typeof setTimeout>>, id: string): void {
    const timer = map.get(id);
    if (timer) clearTimeout(timer);
    map.delete(id);
  }

  /** Route one untrusted group file frame (text or binary). */
  receive(peerId: string, data: string | ArrayBuffer): void {
    if (typeof data !== "string") {
      this.handleBinary(peerId, data);
      return;
    }
    const decoded = decodeFrame(data);
    if (!decoded || !decoded.kind.startsWith("group-file-")) return;
    const frame = decoded as GroupFrame;
    if (frame.room !== this.room) return;
    const peerProfileId = this.transport.peerProfileId(peerId);
    if (!peerProfileId || frame.via !== peerProfileId) {
      this.events.onNotice?.("dropped group file frame with bad relay binding");
      return;
    }
    const group = this.getGroup(frame.conversationId);
    if (!group) return;
    if (this.isHost(group)) this.receiveAsHost(group, peerId, frame);
    else this.receiveAsMember(group, peerId, frame);
  }

  private receiveAsMember(group: GroupRecord, peerId: string, frame: GroupFrame): void {
    if (frame.via !== group.hostId) return;
    switch (frame.kind) {
      case "group-file-offer":
        if (frame.authorId === this.profile.id) return;
        if (!this.isMember(group, frame.authorId)) return;
        void this.handleOffer(group, peerId, frame);
        break;
      case "group-file-end":
        if (frame.authorId === this.profile.id) return;
        void this.handleEnd(frame);
        break;
      case "group-file-accept":
      case "group-file-decline":
        if (frame.authorId !== this.profile.id) return;
        this.handleAuthorConsent(frame);
        break;
      case "group-file-complete":
        if (frame.authorId !== this.profile.id) return;
        this.handleAuthorComplete(frame);
        break;
      case "group-file-cancel":
        this.handleCancel(frame);
        break;
      default:
        break;
    }
  }

  private receiveAsHost(group: GroupRecord, peerId: string, frame: GroupFrame): void {
    switch (frame.kind) {
      case "group-file-offer":
        if (frame.via !== frame.sender || !this.isMember(group, frame.authorId)) return;
        void this.handleRelayOffer(group, peerId, frame);
        break;
      case "group-file-accept":
      case "group-file-decline":
        if (frame.via !== frame.sender || frame.recipientId !== frame.sender) return;
        this.handleHostConsent(group, frame);
        break;
      case "group-file-complete":
        if (frame.via !== frame.sender || frame.recipientId !== frame.sender) return;
        this.handleHostComplete(group, frame);
        break;
      case "group-file-end":
        if (frame.via !== frame.sender || frame.authorId !== frame.sender) return;
        void this.handleEnd(frame);
        break;
      case "group-file-cancel":
        this.handleCancel(frame);
        break;
      default:
        break;
    }
  }

  private async handleOffer(
    group: GroupRecord,
    peerId: string,
    frame: GroupFileOfferFrame,
  ): Promise<void> {
    if (!validOfferShape(frame) || !validSha256(frame.sha256)) return;
    if (this.incoming.has(frame.id)) return;
    const now = this.now();
    const record: FileRecord = {
      id: frame.id,
      conversationId: group.id,
      direction: "in",
      authorId: frame.authorId,
      name: sanitizeFileName(frame.name),
      size: frame.size,
      type: safeFileType(frame.fileType),
      sha256: frame.sha256,
      chunkSize: frame.chunkSize,
      totalChunks: frame.totalChunks,
      state: "waiting",
      progress: 0,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await this.storage.putFile(record);
    } catch (error) {
      this.events.onStorageError?.("putFile", error);
      return;
    }
    this.incoming.set(record.id, {
      record,
      groupId: group.id,
      authorId: frame.authorId,
      peerId,
      chunks: [],
      receivedBytes: 0,
      expectedIndex: 0,
      writeChain: Promise.resolve(),
    });
    this.armOfferTimer(record.id);
    this.events.onOffer?.(record, group.id, frame.authorId);
    this.emitChange();
  }

  private async handleRelayOffer(
    group: GroupRecord,
    authorPeerId: string,
    frame: GroupFileOfferFrame,
  ): Promise<void> {
    if (!validOfferShape(frame) || !validSha256(frame.sha256)) return;
    if (this.relays.has(frame.id)) return;
    const now = this.now();
    const groupRecipients: FileRecord["groupRecipients"] = {};
    const recipients = new Map<string, RecipientSend>();
    for (const member of group.members) {
      if (member.profileId === frame.authorId) continue;
      recipients.set(member.profileId, recipient());
      groupRecipients[member.profileId] = "pending";
    }
    const record: FileRecord = {
      id: frame.id,
      conversationId: group.id,
      direction: "in",
      authorId: frame.authorId,
      name: sanitizeFileName(frame.name),
      size: frame.size,
      type: safeFileType(frame.fileType),
      sha256: frame.sha256,
      chunkSize: frame.chunkSize,
      totalChunks: frame.totalChunks,
      // The host is also a recipient: its consent state is "waiting"
      // until it accepts. Relay progress is tracked separately.
      state: "waiting",
      progress: 0,
      groupRecipients,
      createdAt: now,
      updatedAt: now,
    };
    const relay: Relay = {
      record,
      groupId: group.id,
      authorId: frame.authorId,
      authorPeerId,
      recipients,
      nextIndex: 0,
      receivedBytes: 0,
    };
    this.relays.set(record.id, relay);
    await this.persist(record);

    for (const member of group.members) {
      if (member.profileId === frame.authorId) continue;
      const state = recipients.get(member.profileId)!;
      if (member.profileId === this.profile.id) {
        // Host is also a recipient: create its incoming record and prompt.
        this.incoming.set(record.id, {
          record,
          groupId: group.id,
          authorId: frame.authorId,
          peerId: authorPeerId,
          chunks: [],
          receivedBytes: 0,
          expectedIndex: 0,
          writeChain: Promise.resolve(),
        });
        this.armOfferTimer(record.id);
        this.events.onOffer?.(record, group.id, frame.authorId);
        continue;
      }
      const peerId = this.transport.peerIdForProfile(member.profileId);
      if (peerId && this.transport.isOpen(peerId)) {
        this.sendToProfile(member.profileId, { ...frame, via: this.profile.id });
      } else {
        state.state = "failed";
        record.groupRecipients![member.profileId] = "failed";
        this.sendToProfile(frame.authorId, {
          v: 1,
          kind: "group-file-complete",
          room: this.room,
          conversationId: group.id,
          sender: this.profile.id,
          via: this.profile.id,
          id: record.id,
          ts: this.now(),
          authorId: frame.authorId,
          recipientId: member.profileId,
          ok: false,
          error: "offline",
        });
      }
    }
    this.emitChange();
  }

  private handleAuthorConsent(frame: GroupFileAcceptFrame | GroupFileDeclineFrame): void {
    const outgoing = this.outgoing.get(frame.id);
    if (!outgoing || outgoing.groupId !== frame.conversationId) return;
    const state = outgoing.recipients.get(frame.recipientId);
    if (!state) return;
    if (frame.kind === "group-file-accept") {
      state.state = "accepted";
      outgoing.record.groupRecipients![frame.recipientId] = "accepted";
    } else {
      state.state = "declined";
      outgoing.record.groupRecipients![frame.recipientId] = "declined";
      this.finalizeOutgoing(outgoing);
    }
    outgoing.record.updatedAt = this.now();
    void this.persist(outgoing.record);
    this.emitChange();
  }

  private handleHostConsent(group: GroupRecord, frame: GroupFileAcceptFrame | GroupFileDeclineFrame): void {
    const outgoing = this.outgoing.get(frame.id);
    if (outgoing && outgoing.groupId === group.id) {
      const state = outgoing.recipients.get(frame.recipientId);
      if (!state) return;
      if (state.state === "failed") return;
      if (frame.kind === "group-file-accept") {
        state.state = "accepted";
        outgoing.record.state = "sending";
        outgoing.record.groupRecipients![frame.recipientId] = "accepted";
        void this.pumpHostRecipient(outgoing, frame.recipientId);
      } else {
        state.state = "declined";
        outgoing.record.groupRecipients![frame.recipientId] = "declined";
        this.finalizeOutgoing(outgoing);
      }
      outgoing.record.updatedAt = this.now();
      void this.persist(outgoing.record);
      this.emitChange();
      return;
    }
    const relay = this.relays.get(frame.id);
    if (!relay || relay.groupId !== group.id) return;
    const state = relay.recipients.get(frame.recipientId);
    if (!state) return;
    if (state.state === "failed") return;
    if (frame.kind === "group-file-accept") {
      state.state = "accepted";
      relay.record.groupRecipients![frame.recipientId] = "accepted";
      void this.pumpRelayRecipient(relay, frame.recipientId);
    } else {
      state.state = "declined";
      state.queue = [];
      state.queuedBytes = 0;
      relay.record.groupRecipients![frame.recipientId] = "declined";
    }
    relay.record.updatedAt = this.now();
    void this.persist(relay.record);
    // Tell the author about this recipient's decision.
    this.sendToProfile(relay.authorId, { ...frame, via: this.profile.id });
    this.emitChange();
  }

  private handleAuthorComplete(frame: GroupFileCompleteFrame): void {
    const outgoing = this.outgoing.get(frame.id);
    if (!outgoing || outgoing.groupId !== frame.conversationId) return;
    const state = outgoing.recipients.get(frame.recipientId);
    if (!state) return;
    state.state = frame.ok ? "complete" : "failed";
    outgoing.record.groupRecipients![frame.recipientId] = frame.ok ? "complete" : "failed";
    outgoing.record.updatedAt = this.now();
    this.finalizeOutgoing(outgoing);
    void this.persist(outgoing.record);
    this.emitChange();
  }

  private handleHostComplete(group: GroupRecord, frame: GroupFileCompleteFrame): void {
    const outgoing = this.outgoing.get(frame.id);
    if (outgoing && outgoing.groupId === group.id) {
      const state = outgoing.recipients.get(frame.recipientId);
      if (!state) return;
      state.state = frame.ok ? "complete" : "failed";
      outgoing.record.groupRecipients![frame.recipientId] = frame.ok ? "complete" : "failed";
      this.finalizeOutgoing(outgoing);
      void this.persist(outgoing.record);
      this.emitChange();
      return;
    }
    const relay = this.relays.get(frame.id);
    if (!relay || relay.groupId !== group.id) return;
    const state = relay.recipients.get(frame.recipientId);
    if (state) state.state = frame.ok ? "complete" : "failed";
    relay.record.groupRecipients![frame.recipientId] = frame.ok ? "complete" : "failed";
    void this.persist(relay.record);
    this.sendToProfile(relay.authorId, { ...frame, via: this.profile.id });
    this.emitChange();
  }

  private finalizeOutgoing(outgoing: Outgoing): void {
    const states = [...outgoing.recipients.values()].map((r) => r.state);
    if (!states.every((s) => s === "complete" || s === "declined" || s === "failed")) return;
    const anyComplete = states.some((s) => s === "complete");
    outgoing.record.state = anyComplete ? "complete" : "failed";
    if (anyComplete) outgoing.record.progress = outgoing.record.size;
    if (outgoing.blob) outgoing.record.blob = outgoing.blob;
    outgoing.record.updatedAt = this.now();
    if (this.activeOutgoing === outgoing.record.id) this.activeOutgoing = null;
    this.events.onComplete?.(outgoing.record);
  }

  private handleCancel(frame: GroupFileCancelFrame): void {
    const outgoing = this.outgoing.get(frame.id);
    if (outgoing && outgoing.groupId === frame.conversationId) {
      const state = outgoing.recipients.get(frame.recipientId);
      if (state) state.state = "failed";
      outgoing.record.groupRecipients![frame.recipientId] = "failed";
      this.finalizeOutgoing(outgoing);
      void this.persist(outgoing.record);
      this.emitChange();
      return;
    }
    const relay = this.relays.get(frame.id);
    if (relay && relay.groupId === frame.conversationId) {
      if (frame.recipientId === relay.authorId && frame.authorId === relay.authorId) {
        void this.failRelay(relay, frame.reason || "cancelled by author");
        return;
      }
      const state = relay.recipients.get(frame.recipientId);
      if (state) {
        state.state = "failed";
        state.queue = [];
        state.queuedBytes = 0;
      }
      relay.record.groupRecipients![frame.recipientId] = "failed";
      void this.persist(relay.record);
      this.sendToProfile(relay.authorId, { ...frame, via: this.profile.id });
      this.emitChange();
      return;
    }
    const incoming = this.incoming.get(frame.id);
    if (incoming && incoming.groupId === frame.conversationId) {
      this.clearTimer(this.stallTimers, frame.id);
      incoming.record.state = frame.reason === "slow recipient" ? "failed" : "cancelled";
      incoming.record.error = frame.reason;
      void this.persist(incoming.record);
      this.releaseIncoming(frame.id);
      this.emitChange();
    }
  }

  private handleBinary(peerId: string, data: ArrayBuffer): void {
    const decoded = decodeChunk(data);
    if (!decoded) {
      this.events.onNotice?.("dropped malformed group chunk");
      return;
    }
    const { header, payload } = decoded;
    const relay = this.relays.get(header.transferId);
    if (relay) {
      if (relay.authorPeerId !== peerId) return;
      if (header.conversationId !== relay.groupId) return;
      if (header.index !== relay.nextIndex) {
        void this.failRelay(relay, "out-of-order chunk");
        return;
      }
      const expectedLength =
        header.index === relay.record.totalChunks - 1
          ? relay.record.size - relay.record.chunkSize * header.index
          : relay.record.chunkSize;
      if (payload.length !== expectedLength || payload.length > CHUNK_BYTES) {
        void this.failRelay(relay, "malformed chunk length");
        return;
      }
      relay.nextIndex += 1;
      relay.receivedBytes += payload.length;
      relay.record.progress = relay.receivedBytes;
      relay.record.updatedAt = this.now();
      if (relay.nextIndex % PROGRESS_EVERY === 0 || relay.nextIndex >= relay.record.totalChunks) {
        void this.persist(relay.record);
      }
      let recipientFailed = false;
      for (const [profileId, state] of relay.recipients) {
        if (state.state === "declined" || state.state === "failed" || state.state === "complete") continue;
        if (profileId === this.profile.id) {
          if (state.state === "accepted") {
            const incoming = this.incoming.get(relay.record.id);
            if (incoming) void this.acceptChunk(incoming, payload);
          } else {
            this.queueFor(relay, state, payload);
          }
        } else if (state.state === "accepted") {
          state.queue.push(new Uint8Array(payload));
          state.queuedBytes += payload.length;
          if (state.queuedBytes > RELAY_QUEUE_MAX) {
            recipientFailed = true;
            state.state = "failed";
            state.queue = [];
            state.queuedBytes = 0;
            relay.record.groupRecipients![profileId] = "failed";
            const peer = this.transport.peerIdForProfile(profileId);
            if (peer) {
              this.sendToPeer(peer, {
                v: 1,
                kind: "group-file-cancel",
                room: this.room,
                conversationId: relay.groupId,
                sender: this.profile.id,
                via: this.profile.id,
                id: relay.record.id,
                ts: this.now(),
                authorId: relay.authorId,
                recipientId: profileId,
                reason: "slow recipient",
              });
            }
            this.sendToProfile(relay.authorId, {
              v: 1,
              kind: "group-file-complete",
              room: this.room,
              conversationId: relay.groupId,
              sender: this.profile.id,
              via: this.profile.id,
              id: relay.record.id,
              ts: this.now(),
              authorId: relay.authorId,
              recipientId: profileId,
              ok: false,
              error: "slow recipient",
            });
          } else {
            void this.pumpRelayRecipient(relay, profileId);
          }
        } else {
          this.queueFor(relay, state, payload);
        }
      }
      if (recipientFailed || this.progressTick.ready(relay.nextIndex >= relay.record.totalChunks)) {
        this.emitChange();
      }
      return;
    }
    const incoming = this.incoming.get(header.transferId);
    if (!incoming || incoming.peerId !== peerId || incoming.record.state !== "receiving") return;
    if (header.conversationId !== incoming.groupId) {
      void this.failIncoming(incoming, "conversation mismatch");
      return;
    }
    if (header.index !== incoming.expectedIndex) {
      void this.failIncoming(incoming, "out-of-order chunk").then(() => this.sendComplete(incoming, false, "out-of-order chunk"));
      return;
    }
    void this.acceptChunk(incoming, payload);
  }

  private queueFor(relay: Relay, state: RecipientSend, payload: Uint8Array): void {
    state.queue.push(new Uint8Array(payload));
    state.queuedBytes += payload.length;
    if (state.queuedBytes > RELAY_QUEUE_MAX) {
      state.state = "failed";
      state.queue = [];
      state.queuedBytes = 0;
      relay.record.groupRecipients![this.profile.id] = "failed";
    }
  }

  private async pumpRelayRecipient(relay: Relay, profileId: string): Promise<void> {
    const state = relay.recipients.get(profileId);
    const peerId = this.transport.peerIdForProfile(profileId);
    if (!state || !peerId || state.pumping || state.state !== "accepted") return;
    state.pumping = true;
    const pacer = new SendPacer(() => this.now());
    try {
      while (state.state === "accepted" && (state.queue.length > 0 || state.endPending)) {
        if (!this.transport.isOpen(peerId)) throw new Error("disconnected");
        if (state.queue.length === 0 && state.endPending) {
          if (!state.endSent) {
            state.endSent = true;
            this.sendToPeer(peerId, {
              v: 1,
              kind: "group-file-end",
              room: this.room,
              conversationId: relay.groupId,
              sender: this.profile.id,
              via: this.profile.id,
              id: relay.record.id,
              ts: this.now(),
              authorId: relay.authorId,
              totalBytes: relay.record.size,
              totalChunks: relay.record.totalChunks,
              sha256: relay.record.sha256,
            });
          }
          break;
        }
        if (this.transport.bufferedAmount(peerId) > GROUP_FILE_HIGH_WATER) {
          await this.transport.waitForDrain(peerId, GROUP_FILE_HIGH_WATER);
          continue;
        }
        const chunk = state.queue.shift()!;
        state.queuedBytes -= chunk.length;
        if (!this.sendBinary(peerId, encodeChunk({ transferId: relay.record.id, conversationId: relay.groupId, index: state.nextIndex }, chunk))) {
          throw new Error("disconnected");
        }
        state.nextIndex += 1;
        await paceAfter(pacer, chunk.length, this.yield);
      }
    } catch {
      state.state = "failed";
      relay.record.groupRecipients![profileId] = "failed";
      await this.persist(relay.record);
      this.emitChange();
    } finally {
      state.pumping = false;
    }
  }

  private async handleEnd(frame: GroupFileEndFrame): Promise<void> {
    const relay = this.relays.get(frame.id);
    if (relay) {
      if (relay.authorId !== frame.authorId) return;
      if (
        frame.totalBytes !== relay.record.size ||
        frame.totalChunks !== relay.record.totalChunks ||
        frame.sha256 !== relay.record.sha256 ||
        relay.receivedBytes !== relay.record.size ||
        relay.nextIndex !== relay.record.totalChunks
      ) {
        await this.failRelay(relay, "incomplete transfer");
        return;
      }
      for (const [profileId, state] of relay.recipients) {
        if (state.state === "declined" || state.state === "failed" || state.state === "complete") continue;
        state.endPending = true;
        if (profileId === this.profile.id) {
          if (state.state === "accepted") void this.drainHostIncoming(relay);
        } else if (state.state === "accepted") {
          void this.pumpRelayRecipient(relay, profileId);
        }
      }
      this.emitChange();
      return;
    }
    const incoming = this.incoming.get(frame.id);
    if (!incoming || incoming.authorId !== frame.authorId) return;
    if (
      frame.totalBytes !== incoming.record.size ||
      frame.totalChunks !== incoming.record.totalChunks ||
      frame.sha256 !== incoming.record.sha256
    ) {
      await this.failIncoming(incoming, "incomplete transfer");
      this.sendComplete(incoming, false, "incomplete transfer");
      return;
    }
    void this.finishIncoming(incoming);
  }

  private async failRelay(relay: Relay, reason: string): Promise<void> {
    relay.record.state = "failed";
    relay.record.error = reason;
    for (const [profileId, state] of relay.recipients) {
      if (state.state === "complete" || state.state === "declined") continue;
      state.state = "failed";
      state.queue = [];
      state.queuedBytes = 0;
      relay.record.groupRecipients![profileId] = "failed";
      if (profileId !== this.profile.id) {
        const peerId = this.transport.peerIdForProfile(profileId);
        if (peerId) {
          this.sendToPeer(peerId, {
            v: 1,
            kind: "group-file-cancel",
            room: this.room,
            conversationId: relay.groupId,
            sender: this.profile.id,
            via: this.profile.id,
            id: relay.record.id,
            ts: this.now(),
            authorId: relay.authorId,
            recipientId: profileId,
            reason,
          });
        }
      }
      this.sendToProfile(relay.authorId, {
        v: 1,
        kind: "group-file-complete",
        room: this.room,
        conversationId: relay.groupId,
        sender: this.profile.id,
        via: this.profile.id,
        id: relay.record.id,
        ts: this.now(),
        authorId: relay.authorId,
        recipientId: profileId,
        ok: false,
        error: reason,
      });
    }
    await this.persist(relay.record);
    this.emitChange();
  }

  handlePeerClose(profileId: string): void {
    for (const outgoing of this.outgoing.values()) {
      const state = outgoing.recipients.get(profileId);
      if (state && state.state !== "complete" && state.state !== "declined") {
        state.state = "failed";
        outgoing.record.groupRecipients![profileId] = "failed";
        this.finalizeOutgoing(outgoing);
        void this.persist(outgoing.record);
      }
    }
    for (const relay of this.relays.values()) {
      if (relay.authorId === profileId) {
        void this.failRelay(relay, "author disconnected");
        continue;
      }
      const state = relay.recipients.get(profileId);
      if (state && state.state !== "complete" && state.state !== "declined") {
        state.state = "failed";
        state.queue = [];
        state.queuedBytes = 0;
        relay.record.groupRecipients![profileId] = "failed";
        void this.persist(relay.record);
        this.sendToProfile(relay.authorId, {
          v: 1,
          kind: "group-file-complete",
          room: this.room,
          conversationId: relay.groupId,
          sender: this.profile.id,
          via: this.profile.id,
          id: relay.record.id,
          ts: this.now(),
          authorId: relay.authorId,
          recipientId: profileId,
          ok: false,
          error: "disconnected",
        });
      }
    }
    for (const incoming of this.incoming.values()) {
      if (incoming.authorId === profileId || incoming.peerId === profileId) {
        void this.failIncoming(incoming, "disconnected");
      }
    }
    this.emitChange();
  }

  async cancelForGroup(groupId: string): Promise<void> {
    for (const outgoing of [...this.outgoing.values()]) {
      if (outgoing.groupId === groupId) await this.cancelOutgoing(outgoing, "history cleared");
    }
    for (const relay of this.relays.values()) {
      if (relay.groupId === groupId) await this.failRelay(relay, "history cleared");
    }
    for (const incoming of [...this.incoming.values()]) {
      if (incoming.groupId === groupId) {
        this.clearTimer(this.stallTimers, incoming.record.id);
        this.clearTimer(this.offerTimers, incoming.record.id);
        incoming.record.state = "cancelled";
        this.releaseIncoming(incoming.record.id);
      }
    }
    this.emitChange();
  }

  async cancelAll(): Promise<void> {
    for (const outgoing of [...this.outgoing.values()]) await this.cancelOutgoing(outgoing, "history cleared");
    for (const relay of this.relays.values()) await this.failRelay(relay, "history cleared");
    for (const incoming of [...this.incoming.values()]) {
      this.clearTimer(this.stallTimers, incoming.record.id);
      this.clearTimer(this.offerTimers, incoming.record.id);
      incoming.record.state = "cancelled";
      this.releaseIncoming(incoming.record.id);
    }
    this.emitChange();
  }

  dispose(): void {
    for (const id of this.offerTimers.keys()) this.clearTimer(this.offerTimers, id);
    for (const id of this.stallTimers.keys()) this.clearTimer(this.stallTimers, id);
  }

  private emitChange(): void {
    this.events.onChange?.();
  }
}