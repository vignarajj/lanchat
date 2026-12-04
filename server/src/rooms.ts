// In-memory room store.
//
// Rooms are signaling boundaries only: the store tracks roster membership and
// routes relay frames. Nothing here is persisted; a server restart loses every
// room, which the plan accepts (local browser history is authoritative).

import type { PeerInfo } from "./protocol.ts";
import { MAX_ROOMS, ROOM_MAX_PEERS, generateRoomCode, validRoomCode } from "./protocol.ts";

export interface RoomPeer extends PeerInfo {
  /** Persistent browser-profile id, when the client supplied one. */
  pid?: string;
  /** Set to null once the socket closes; dead peers are swept. */
  alive: boolean;
}

export interface Room {
  code: string;
  peers: Map<string, RoomPeer>;
}

export type JoinResult =
  | {
      ok: true;
      self: PeerInfo;
      peers: PeerInfo[];
      changed: boolean;
      /** A later join from another tab took this nick over. */
      takeover?: { evictedId: string };
    }
  | { ok: false; code: string; message: string };

export type RouteResult = "delivered" | "unknown-peer" | "closed";

export class RoomStore {
  private rooms = new Map<string, Room>();

  constructor(
    private readonly now: () => number = () => Date.now(),
    private readonly roomId: () => string = generateRoomCode,
  ) {}

  /**
   * Join an existing room by code. Codes are minted out of band (the creator
   * reads one off the spike page), so there is deliberately no
   * "create empty room" here — the first peer always creates it.
   *
   * Duplicate-tab policy (plan §9 1.2): a second join with the same nick
   * evicts the older session instead of failing — the newer tab wins, the
   * evicted socket is closed by the server layer.
   */
  join(code: string, id: string, nick: string, pid?: string): JoinResult {
    if (!validRoomCode(code)) {
      return { ok: false, code: "bad-code", message: "room code must be 6 characters" };
    }
    let room = this.rooms.get(code);
    if (!room) {
      if (this.rooms.size >= MAX_ROOMS) {
        return { ok: false, code: "room-capacity", message: "too many active rooms" };
      }
      room = { code, peers: new Map() };
      this.rooms.set(code, room);
    }
    let evictedId: string | undefined;
    for (const peer of room.peers.values()) {
      const sameProfile = pid !== undefined && peer.pid === pid;
      if ((sameProfile || peer.nick === nick) && peer.alive && peer.id !== id) {
        // Newer tab takes over: drop the older session's roster slot now.
        room.peers.delete(peer.id);
        evictedId = peer.id;
      }
    }
    if (room.peers.size >= ROOM_MAX_PEERS) {
      return { ok: false, code: "room-full", message: "room already has 5 peers" };
    }
    room.peers.set(id, { id, nick, ...(pid !== undefined ? { pid } : {}), alive: true });
    const roster: PeerInfo[] = this.liveRoster(room);
    return evictedId
      ? { ok: true, self: { id, nick }, peers: roster, changed: true, takeover: { evictedId } }
      : { ok: true, self: { id, nick }, peers: roster, changed: true };
  }

  remove(id: string): { room: Room; changed: boolean } | null {
    for (const room of this.rooms.values()) {
      const peer = room.peers.get(id);
      if (peer) {
        room.peers.delete(id);
        return { room, changed: true };
      }
    }
    return null;
  }

  find(id: string): { room: Room; peer: RoomPeer } | null {
    for (const room of this.rooms.values()) {
      const peer = room.peers.get(id);
      if (peer && peer.alive) return { room, peer };
    }
    return null;
  }

  /** Route a relay frame from `fromId` to the peer addressed as `toId`. */
  route(fromId: string, toId: string): RouteResult {
    const hit = this.find(fromId);
    if (!hit) return "closed";
    const target = hit.room.peers.get(toId);
    if (!target || !target.alive) return "unknown-peer";
    return "delivered";
  }

  /** Roster for a room, live peers only. */
  liveRoster(room: Room): PeerInfo[] {
    return [...room.peers.values()].filter((p) => p.alive).map(({ id, nick }) => ({ id, nick }));
  }

  roomOf(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  /** Drop dead peers and rooms with no live members. Call on a timer. */
  sweep(): Room[] {
    const changed: Room[] = [];
    for (const room of this.rooms.values()) {
      let dropped = false;
      for (const peer of room.peers.values()) {
        if (!peer.alive) {
          room.peers.delete(peer.id);
          dropped = true;
        }
      }
      if (room.peers.size === 0) {
        this.rooms.delete(room.code);
      }
      if (dropped && this.rooms.has(room.code)) changed.push(room);
      else if (dropped) changed.push({ code: room.code, peers: new Map() });
    }
    return changed;
  }

  /** Rooms are ephemeral; expose count for heartbeat/health endpoints. */
  size(): number {
    return this.rooms.size;
  }

  // The unused `now` keeps signature room for later expiry logic (offer
  // timeouts stay client-side) without churning every call site.
  clock(): number {
    return this.now();
  }
}
