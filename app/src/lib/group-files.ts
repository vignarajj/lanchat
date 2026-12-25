// Group file transfer, straight from the author to each member (no relay).
//
// The author offers the file to every member who is connected. Each member answers the author, and
// no bytes go to a member before that member accepts. The author then sends to the members who
// accepted a few at a time, so a group of many does not make one device upload to everyone at once;
// a member who has accepted and is waiting their turn is not timed out. A member who declines,
// fails or goes away is failed alone, and never holds up the others or the group's text.

import type { Profile } from "./profile.ts";
import { randomId } from "./profile.ts";
import type { ChatStorage, FileRecord, GroupRecord } from "./storage.ts";
import { paceAfter, ProgressThrottle, SendPacer, sleep, yieldTask } from "./progress.ts";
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

/** The frames of a group file; each names its author. */
type GroupFileFrame = Exclude<GroupFrame, { kind: "group-invite" | "group-msg" | "group-ack" | "group-typing" | "group-system" | "group-have" | "group-info" }>;

/** How long a member's link may stay full before they are failed as too slow. */
export const SLOW_RECIPIENT_MS = 10_000;
/** Members the author sends to at once; the rest wait their turn. */
export const SEND_AT_ONCE = 3;
/** Keep text/control frames from queueing behind a large file burst. */
export const GROUP_FILE_HIGH_WATER = 128 * 1024;
const PROGRESS_EVERY = 32;

type RecipientState = "pending" | "accepted" | "declined" | "complete" | "failed";

interface RecipientSend {
  state: RecipientState;
  offset: number;
  nextIndex: number;
  pumping: boolean;
  endSent: boolean;
}

interface Outgoing {
  record: FileRecord;
  groupId: string;
  source: FileSource;
  blob?: Blob;
  recipients: Map<string, RecipientSend>;
  cancelled: boolean;
  /** Members who accepted and wait for a turn to be sent to. */
  waiting: string[];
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
  /** Consent window for an offer; defaults to OFFER_TTL_MS. */
  offerTtlMs?: number;
  /** Fail a member whose link stays full this long; defaults to SLOW_RECIPIENT_MS. */
  slowMs?: number;
  yield?: () => Promise<void>;
}

const defaultYield = yieldTask;

function recipient(state: RecipientState = "pending"): RecipientSend {
  return { state, offset: 0, nextIndex: 0, pumping: false, endSent: false };
}

/** Offers from one person that may wait for an answer at the same time. */
export const OFFERS_WAITING_MAX = 20;

export class GroupFileManager {
  private readonly storage: ChatStorage;
  profile: Profile;
  room: string;
  private readonly transport: GroupFileTransport;
  private readonly getGroup: (groupId: string) => GroupRecord | undefined;
  private readonly events: GroupFileEvents;
  private readonly now: () => number;
  private readonly stallMs: number;
  private readonly offerTtlMs: number;
  private readonly slowMs: number;
  private readonly yield: () => Promise<void>;
  /** Coalesces per-chunk progress refreshes (see progress.ts). */
  private readonly progressTick = new ProgressThrottle(() => this.now());

  /** Largest group file: never over MAX_FILE_BYTES, and the admin may lower it. */
  private maxBytes = MAX_FILE_BYTES;

  private outgoing = new Map<string, Outgoing>();
  private incoming = new Map<string, Incoming>();
  /** Offers being looked at (file id to author), counted along with the ones waiting for an answer. */
  private offering = new Map<string, string>();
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
    this.offerTtlMs = options.offerTtlMs ?? OFFER_TTL_MS;
    this.slowMs = options.slowMs ?? SLOW_RECIPIENT_MS;
    this.yield = options.yield ?? defaultYield;
  }

  setMaxBytes(bytes: number): void {
    this.maxBytes = Math.min(bytes, MAX_FILE_BYTES);
  }

  /** True while bytes are moving, so leaving the page would break something. */
  get transferring(): boolean {
    return this.activeOutgoing !== null || [...this.incoming.values()].some((i) => i.record.state === "receiving");
  }

  get activeOutgoingId(): string | null {
    return this.activeOutgoing;
  }

  record(id: string): FileRecord | undefined {
    return (
      this.outgoing.get(id)?.record ??
      this.incoming.get(id)?.record
    );
  }

  /** Any connected member's link, to ask how large a message it takes. */
  private anyMemberPeer(group: GroupRecord): string | undefined {
    for (const member of group.members) {
      if (member.profileId === this.profile.id || member.left) continue;
      const peerId = this.transport.peerIdForProfile(member.profileId);
      if (peerId && this.transport.isOpen(peerId)) return peerId;
    }
    return undefined;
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

  /** What a recipient says about a file goes straight to its author. */
  private sendToAuthor(frame: Frame): boolean {
    return this.sendToProfile((frame as { authorId: string }).authorId, frame);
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
    if (!Number.isSafeInteger(source.size) || source.size < 0 || source.size > this.maxBytes) {
      throw new Error(`file exceeds the ${this.maxBytes / (1024 * 1024)} MiB limit`);
    }
    const negotiated = this.transport.maxMessageSize(this.anyMemberPeer(group) ?? "");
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
      cancelled: false,
      waiting: [],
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
    // The file goes from me to each member, who answers me; nothing passes through anyone else.
    for (const member of group.members) {
      if (member.profileId === this.profile.id) continue;
      const peerId = member.left ? undefined : this.transport.peerIdForProfile(member.profileId);
      if (peerId && this.transport.isOpen(peerId)) {
        this.sendToProfile(member.profileId, offer);
      } else {
        recipients.get(member.profileId)!.state = "failed";
        record.groupRecipients![member.profileId] = "failed";
      }
    }
    if ([...recipients.values()].every((r) => r.state === "failed")) {
      record.state = "failed";
      record.error = "nobody is connected";
      await this.persist(record);
      this.activeOutgoing = null;
      throw new Error("nobody else in the group is connected");
    }
    record.state = "offering";
    await this.persist(record);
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
        if (outgoing && !outgoing.cancelled && (outgoing.record.state === "offering" || outgoing.record.state === "sending")) {
          void this.expireOffer(outgoing);
          return;
        }
        const incoming = this.incoming.get(id);
        if (incoming && incoming.record.state === "waiting") {
          void this.decline(id, "expired");
        }
      }, this.offerTtlMs),
    );
  }

  /** Give the members waiting their turn the sending slots that are free. */
  private startWaiting(outgoing: Outgoing): void {
    if (outgoing.cancelled) return;
    let active = [...outgoing.recipients.values()].filter((r) => r.pumping).length;
    while (active < SEND_AT_ONCE && outgoing.waiting.length > 0) {
      const profileId = outgoing.waiting.shift()!;
      if (outgoing.recipients.get(profileId)?.state !== "accepted") continue;
      active++;
      void this.pumpHostRecipient(outgoing, profileId);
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
          const drained = await Promise.race([
            this.transport.waitForDrain(peerId, GROUP_FILE_HIGH_WATER).then(() => true),
            sleep(this.slowMs).then(() => false),
          ]);
          // A link that stays full is failed alone; the others carry on.
          if (!drained && this.transport.bufferedAmount(peerId) > GROUP_FILE_HIGH_WATER) throw new Error("slow recipient");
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
    } catch (error) {
      state.state = "failed";
      outgoing.record.groupRecipients![profileId] = "failed";
      if (error instanceof Error && error.message === "slow recipient") {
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
          reason: "slow recipient",
        });
      }
      this.finalizeOutgoing(outgoing);
      await this.persist(outgoing.record);
      this.emitChange();
    } finally {
      state.pumping = false;
      this.startWaiting(outgoing);
    }
  }

  /** The offer window is over: members who never answered are let go, and the rest are sent to. */
  private async expireOffer(outgoing: Outgoing): Promise<void> {
    const pending = [...outgoing.recipients].filter(([, r]) => r.state === "pending");
    const anyone = [...outgoing.recipients.values()].some((r) => r.state === "accepted" || r.state === "complete");
    if (!anyone) {
      await this.cancelOutgoing(outgoing, "offer expired");
      return;
    }
    for (const [profileId, state] of pending) {
      state.state = "declined";
      outgoing.record.groupRecipients![profileId] = "declined";
      this.sendToProfile(profileId, {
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
        reason: "offer expired",
      });
    }
    this.finalizeOutgoing(outgoing);
    await this.persist(outgoing.record);
    this.emitChange();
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
    this.sendToAuthor({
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
    // No timer until the first bytes arrive: the author sends to a few members at a time, and
    // this one may be waiting for a turn. A lost link to the author fails it (handlePeerClose).
    this.emitChange();
  }

  async decline(transferId: string, reason = "declined"): Promise<void> {
    const incoming = this.incoming.get(transferId);
    if (!incoming || incoming.record.state !== "waiting") return;
    incoming.record.state = "declined";
    incoming.record.error = reason;
    incoming.record.updatedAt = this.now();
    await this.persist(incoming.record);
    this.sendToAuthor({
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
      this.sendToAuthor({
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
    this.sendToAuthor({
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

  private armStallTimer(id: string, ms = this.stallMs): void {
    this.clearTimer(this.stallTimers, id);
    this.stallTimers.set(
      id,
      setTimeout(() => {
        this.stallTimers.delete(id);
        const incoming = this.incoming.get(id);
        if (incoming && incoming.record.state === "receiving") {
          void this.failIncoming(incoming, "stalled").then(() => this.sendComplete(incoming, false, "stalled"));
        }
      }, ms),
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
    const frame = decoded as GroupFileFrame;
    if (frame.room !== this.room) return;
    const peerProfileId = this.transport.peerProfileId(peerId);
    if (!peerProfileId || frame.via !== peerProfileId) {
      this.events.onNotice?.("dropped group file frame with bad relay binding");
      return;
    }
    const group = this.getGroup(frame.conversationId);
    if (!group || !this.isMember(group, frame.sender) || frame.via !== frame.sender) return;
    if (frame.authorId === this.profile.id) {
      // My file: what comes back is from a member, about themselves.
      if (!("recipientId" in frame) || frame.recipientId !== frame.sender) return;
      switch (frame.kind) {
        case "group-file-accept":
        case "group-file-decline":
          this.handleConsent(group, frame);
          break;
        case "group-file-complete":
          this.handleRecipientComplete(group, frame);
          break;
        case "group-file-cancel":
          this.handleCancel(frame);
          break;
        default:
          break;
      }
      return;
    }
    // Someone else's file: only the author speaks for it, straight to me.
    if (frame.authorId !== frame.sender) return;
    switch (frame.kind) {
      case "group-file-offer":
        void this.handleOffer(group, peerId, frame);
        break;
      case "group-file-end":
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
    if (this.incoming.has(frame.id) || this.offering.has(frame.id)) return;
    // One person holding up many questions at once is not sharing; the oldest must be answered first.
    // Counted before anything is waited for, so a burst of offers cannot all slip past the count.
    let waiting = 0;
    for (const other of this.incoming.values()) {
      if (other.authorId === frame.authorId && other.record.state === "waiting") waiting++;
    }
    for (const author of this.offering.values()) if (author === frame.authorId) waiting++;
    if (waiting >= OFFERS_WAITING_MAX) return;
    this.offering.set(frame.id, frame.authorId);
    try {
      await this.takeOffer(group, peerId, frame);
    } finally {
      this.offering.delete(frame.id);
    }
  }

  private async takeOffer(group: GroupRecord, peerId: string, frame: GroupFileOfferFrame): Promise<void> {
    // A file we already have a record of (done, declined, failed) is not offered again: the author could
    // otherwise replace what was saved with an empty record by repeating an old id.
    try {
      if (await this.storage.getFile(frame.id)) return;
    } catch (error) {
      this.events.onStorageError?.("getFile", error);
      return;
    }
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
    if (frame.size > this.maxBytes) {
      await this.decline(record.id, "over the size limit");
      return;
    }
    this.armOfferTimer(record.id);
    this.events.onOffer?.(record, group.id, frame.authorId);
    this.emitChange();
  }

  private handleConsent(group: GroupRecord, frame: GroupFileAcceptFrame | GroupFileDeclineFrame): void {
    const outgoing = this.outgoing.get(frame.id);
    if (outgoing && outgoing.groupId === group.id) {
      const state = outgoing.recipients.get(frame.recipientId);
      // Only a member still deciding can answer; one already failed, done or heard from keeps that.
      if (!state || state.state !== "pending") return;
      if (frame.kind === "group-file-accept") {
        state.state = "accepted";
        outgoing.record.state = "sending";
        outgoing.record.groupRecipients![frame.recipientId] = "accepted";
        outgoing.waiting.push(frame.recipientId);
        this.startWaiting(outgoing);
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
  }

  private handleRecipientComplete(group: GroupRecord, frame: GroupFileCompleteFrame): void {
    const outgoing = this.outgoing.get(frame.id);
    if (outgoing && outgoing.groupId === group.id) {
      const state = outgoing.recipients.get(frame.recipientId);
      if (!state || state.state === "declined") return;
      state.state = frame.ok ? "complete" : "failed";
      outgoing.record.groupRecipients![frame.recipientId] = frame.ok ? "complete" : "failed";
      this.finalizeOutgoing(outgoing);
      void this.persist(outgoing.record);
      this.emitChange();
      return;
    }
  }

  private finalizeOutgoing(outgoing: Outgoing): void {
    // A member settled (declined, failed, done): the next one waiting gets a turn.
    this.startWaiting(outgoing);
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
    const incoming = this.incoming.get(frame.id);
    // A cancel that crossed the last piece on the way does not take back a received file.
    if (incoming && incoming.groupId === frame.conversationId && incoming.authorId === frame.sender && incoming.record.state !== "complete") {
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

  private async handleEnd(frame: GroupFileEndFrame): Promise<void> {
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
    // Only what is still under way: a file already received (or declined) stays as it is.
    const live = new Set(["offering", "waiting", "sending", "receiving"]);
    for (const incoming of this.incoming.values()) {
      if ((incoming.authorId === profileId || incoming.peerId === profileId) && live.has(incoming.record.state)) {
        void this.failIncoming(incoming, "disconnected");
      }
    }
    this.emitChange();
  }

  async cancelForGroup(groupId: string): Promise<void> {
    for (const outgoing of [...this.outgoing.values()]) {
      if (outgoing.groupId === groupId) await this.cancelOutgoing(outgoing, "history cleared");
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