// Room announcement (0.5 phase 2, room controls).
//
// The room owner can pin one short notice for everyone in the room. The
// signaling server only knows who the owner is; the text itself travels over
// the DataChannels like every other payload, so the server never sees it.
//
// Rules:
// - only the owner posts or clears; the owner re-sends the current notice to
//   each peer whose channel becomes ready, so latecomers see it too;
// - receivers keep a notice only when its sender is the current owner's
//   profile, and drop it when ownership passes to someone else;
// - nothing is stored: the notice lives as long as this room session.

import { ANNOUNCEMENT_MAX, decodeFrame, encodeFrame, type RoomAnnounceFrame } from "./wire.ts";

export interface Announcement {
  text: string;
  postedAt: number;
  /** Profile id of the owner who posted it. */
  author: string;
}

export interface AnnouncementTransport {
  isOpen(peerId: string): boolean;
  send(peerId: string, data: string): boolean;
  /** Room peers (session ids) other than us. */
  peers(): string[];
  peerProfileId(peerId: string): string | undefined;
}

export interface RoomAnnouncementsOptions {
  room: string;
  profileId: string;
  transport: AnnouncementTransport;
  /** Profile id of the current owner, when known. */
  ownerProfileId: () => string | undefined;
  now?: () => number;
  onChange?: () => void;
}

export function validAnnouncement(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 0 && [...trimmed].length <= ANNOUNCEMENT_MAX;
}

export class RoomAnnouncements {
  room: string;
  profileId: string;
  current: Announcement | null = null;
  private readonly transport: AnnouncementTransport;
  private readonly ownerProfileId: () => string | undefined;
  private readonly now: () => number;
  private readonly onChange: () => void;
  private seq = 0;

  constructor(options: RoomAnnouncementsOptions) {
    this.room = options.room;
    this.profileId = options.profileId;
    this.transport = options.transport;
    this.ownerProfileId = options.ownerProfileId;
    this.now = options.now ?? (() => Date.now());
    this.onChange = options.onChange ?? (() => {});
  }

  private get isOwner(): boolean {
    return this.ownerProfileId() === this.profileId;
  }

  /** Owner only. Returns false when not the owner or the text is invalid. */
  post(text: string): boolean {
    if (!this.isOwner || !validAnnouncement(text)) return false;
    this.current = { text: text.trim(), postedAt: this.now(), author: this.profileId };
    this.broadcast();
    this.onChange();
    return true;
  }

  /** Owner only. */
  clear(): boolean {
    if (!this.isOwner) return false;
    this.current = null;
    this.broadcast();
    this.onChange();
    return true;
  }

  /** A peer's channel is ready: the owner brings it up to date. */
  handlePeerReady(peerId: string): void {
    if (this.isOwner && this.current) this.sendTo(peerId);
  }

  /** Ownership may have changed: a notice from a former owner goes away. */
  handleOwnerChange(): void {
    if (!this.current) return;
    const owner = this.ownerProfileId();
    if (owner !== undefined && owner !== this.current.author) {
      this.current = null;
      this.onChange();
    }
  }

  receive(peerId: string, data: string | ArrayBuffer): void {
    if (typeof data !== "string") return;
    const frame = decodeFrame(data);
    if (!frame || frame.kind !== "room-announce" || frame.room !== this.room) return;
    const sender = this.transport.peerProfileId(peerId);
    if (!sender || frame.sender !== sender) return;
    if (this.ownerProfileId() !== sender) return;
    if (frame.text.length === 0) {
      if (this.current === null) return;
      this.current = null;
    } else {
      if (this.current && this.current.author === sender && this.current.postedAt > frame.postedAt) return;
      this.current = { text: frame.text, postedAt: frame.postedAt, author: sender };
    }
    this.onChange();
  }

  private broadcast(): void {
    for (const peerId of this.transport.peers()) this.sendTo(peerId);
  }

  private sendTo(peerId: string): void {
    if (!this.transport.isOpen(peerId)) return;
    const frame: RoomAnnounceFrame = {
      v: 1,
      kind: "room-announce",
      room: this.room,
      sender: this.profileId,
      id: `ann-${this.profileId}-${++this.seq}`,
      ts: this.now(),
      conversationId: "",
      text: this.current?.text ?? "",
      postedAt: this.current?.postedAt ?? this.now(),
    };
    this.transport.send(peerId, encodeFrame(frame));
  }
}
