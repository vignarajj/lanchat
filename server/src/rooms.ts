// In-memory room store.
//
// Rooms are signaling boundaries only: the store tracks roster membership and
// routes relay frames. Local browser history is authoritative for what was
// said.
//
// Without an admin, nothing here is kept: a server restart loses every room.
// With one (0.9, `manage`), only the admin makes rooms, so they are saved and
// stay until the admin deletes them. Owner controls then belong to whoever is
// signed in as admin, and never pass to a member.
//
// Who someone is (people.ts) is decided here, before any of the room's own
// rules: a browser the server does not know has to give the PIN of the person
// whose name or profile id it takes up.
//
// Room controls (0.5 phase 2) live here too, because the server is the only
// place that can enforce them: the creator owns the room, the owner can lock
// it, require a passcode from new joiners, and remove a member. A removed
// profile cannot rejoin while the room exists.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { PeerInfo, RequestOutcome, RoomListing } from "./protocol.ts";
import {
  ADMIT_TTL_MS,
  DENY_COOLDOWN_MS,
  DISCOVERY_LIST_MAX,
  MAX_PENDING_PER_ROOM,
  MAX_ROOMS,
  ROOM_NAME_MAX,
  OWNER_GRACE_MS,
  EMPTY_ROOM_GRACE_MS,
  PASSCODE_ATTEMPTS,
  PASSCODE_WINDOW_MS,
  REQUESTS_PER_ADDRESS,
  REQUEST_TTL_MS,
  REQUEST_WINDOW_MS,
  ROOM_MAX_PEERS,
  generateRoomCode,
  validPasscode,
  validRoomCode,
  validRoomName,
} from "./protocol.ts";
import { People, type Person } from "./people.ts";

/** How many deleted room codes are remembered. */
const DELETED_MAX = 1000;

/** How many past joiners a room names. */
const PEOPLE_MAX = 50;

/** How many members a saved room remembers; the longest-standing go first. */
const MEMBERS_MAX = 200;

/** A room as it is kept on disk for a server with an admin. */
export interface SavedRoom {
  code: string;
  name?: string;
  visible: boolean;
  locked: boolean;
  /** SHA-256 of the room passcode, as hex. */
  passcodeHash?: string;
  members: string[];
  removed: string[];
  people: [string, string][];
}

/** A room as the admin's list shows it. */
export interface AdminRoom {
  code: string;
  name: string | null;
  /** People connected now. */
  people: number;
  visible: boolean;
  locked: boolean;
  passcode: boolean;
}

/** What the admin changes about a room; absent fields stay as they are. */
export interface RoomChange {
  name?: string | null;
  visible?: boolean;
  locked?: boolean;
  passcode?: string | null;
}

/** The person list as the admin's page shows it. */
export interface AdminPerson {
  name: string;
  browsers: number;
  /** When one of them last joined. */
  seen: number;
}

/**
 * The browser behind a join, its signature already checked by the server
 * layer. Without one there are no people and no PINs (unit tests of the
 * room rules).
 */
export interface Identity {
  key: string;
  pin?: string;
  newPin?: string;
}

export interface Managed {
  rooms: SavedRoom[];
  people?: Person[];
  savePeople?: (people: Person[]) => void;
  /** Is this the token of an admin who is signed in right now? */
  isAdmin: (token: string) => boolean;
  save: (rooms: SavedRoom[]) => void;
}

export interface RoomPeer extends PeerInfo {
  /** Persistent browser-profile id, when the client supplied one. */
  pid?: string;
  /** Set to null once the socket closes; dead peers are swept. */
  alive: boolean;
  /** Store-clock time of this join: the longest-present member inherits ownership. */
  joinedAt: number;
  /** The admin sign-in this connection joined with. */
  adminToken?: string;
  /** The device key this connection proved it holds. */
  key?: string;
  /** Which device this connection comes from (see `deviceKey`), when the server keeps one user per device. */
  device?: string;
}

export interface Room {
  code: string;
  peers: Map<string, RoomPeer>;
  /** Identity key (see identityKey) of the owner; the creator by default. */
  ownerKey?: string;
  /** Identity key of whoever made the room; they are the owner whenever here. */
  creatorKey?: string;
  /** Set while the owner is disconnected; ownership passes after OWNER_GRACE_MS. */
  ownerLeftAt?: number;
  /** When the last person went; see EMPTY_ROOM_GRACE_MS. */
  emptiedAt?: number;
  locked: boolean;
  /** SHA-256 of the passcode; the passcode itself is never stored or sent. */
  passcodeHash?: Buffer;
  /** Identity keys that have joined: they may rejoin a locked or passcode room. */
  members: Set<string>;
  /** Identity keys the owner removed. */
  removed: Set<string>;
  /** Name for the nearby-rooms list, set by the owner. */
  name?: string;
  /** Listed to people on this server. Off by default; only the owner can turn it on. */
  visible: boolean;
  /** Opaque id used in the nearby-rooms list. Unrelated to the room code. */
  listingId: string;
  /** Everyone who has joined, by profile id, with the name last used. */
  people: Map<string, string>;
  /** Nick of the current owner, for the default room name. */
  ownerNick?: string;
  /** Approval tokens by identity key: let one approved profile in, once, in place of the passcode. */
  admitted: Map<string, { token: string; expires: number }>;
}

/** A person asking a listed room's members to let them in (0.6 phase B). */
export interface PendingRequest {
  id: string;
  code: string;
  key: string;
  nick: string;
  pid?: string;
  /** Server-layer id of the requester's socket. */
  requesterId: string;
  createdAt: number;
}

export type RequestResult =
  | { ok: true; request: PendingRequest; room: Room }
  | { ok: false; code: string; message: string };

export type DecideResult =
  | { ok: true; request: PendingRequest; room: Room; outcome: RequestOutcome; token?: string }
  | { ok: false; code: string; message: string };

export interface RoomState {
  owner: string | null;
  locked: boolean;
  passcode: boolean;
  name: string | null;
  visible: boolean;
  /** Everyone who has joined, connected or not, so members can list them. */
  members: { pid: string; nick: string }[];
  /** Profile ids the owner removed. */
  removed: string[];
}

export type JoinResult =
  | {
      ok: true;
      self: PeerInfo;
      peers: PeerInfo[];
      changed: boolean;
      /** Sessions of the same person that this join replaced. */
      takeover?: { evictedIds: string[] };
    }
  | Refusal;

type Refusal = { ok: false; code: string; message: string };

/**
 * Who is asking. `known`: a browser of theirs. `pin`: another one, which gave
 * the right PIN. `new`: nobody holds the name or the profile id.
 */
type Who = { kind: "known" | "pin"; person: Person } | { kind: "new" };

const NICK_TAKEN: Refusal = { ok: false, code: "nick-taken", message: "someone in that room already uses that name" };
const REMOVED: Refusal = { ok: false, code: "removed", message: "the room owner removed you from this room" };
const LOCKED: Refusal = { ok: false, code: "room-locked", message: "the room owner has locked this room" };

/** A join that stopped to ask for a PIN keeps its approval at least this long. */
const ADMIT_WHILE_CHOOSING_MS = 5 * 60_000;

export type RouteResult = "delivered" | "unknown-peer" | "closed";

export type ControlResult =
  | { ok: true; room: Room }
  | { ok: false; code: "not-in-room" | "not-owner" | "unknown-peer" | "bad-request"; message: string };

/**
 * Identity used by room controls. The persistent profile id when the client
 * sent one (every current client does); older clients fall back to the nick,
 * which is what their duplicate-tab takeover already keys on.
 */
function identityKey(nick: string, pid?: string): string {
  return pid !== undefined ? `pid:${pid}` : `nick:${nick}`;
}

function hashPasscode(passcode: string): Buffer {
  return createHash("sha256").update(passcode.trim(), "utf8").digest();
}

export class RoomStore {
  private rooms = new Map<string, Room>();
  /** Wrong-passcode times per `${room}|${address}`, for the attempt limit. */
  private passcodeFailures = new Map<string, number[]>();
  /** Open join requests by id (0.6). */
  private pending = new Map<string, PendingRequest>();
  /** Codes of rooms their owner deleted, so that open tabs cannot bring them back. */
  private deleted = new Set<string>();
  /** `${room}|${identity key}` to the time a denial stops counting. */
  private denied = new Map<string, number>();
  /** Request times per remote address, for the per-address limit. */
  private requestTimes = new Map<string, number[]>();
  /** Set when the server has an admin. */
  private managed: Managed | undefined;
  private people: People;

  constructor(
    private readonly now: () => number = () => Date.now(),
    private readonly roomId: () => string = generateRoomCode,
    /** Tests raise the per-address request limit so one machine can play many people. */
    private readonly options: { requestsPerAddress?: number; peopleCapacity?: number } = {},
  ) {
    this.people = new People([], now, undefined, options.peopleCapacity);
  }

  /** From now on only `createRoom` makes rooms, and they are saved. */
  manage(managed: Managed): void {
    this.managed = managed;
    this.people = new People(managed.people, this.now, managed.savePeople, this.options.peopleCapacity);
    for (const saved of managed.rooms) {
      const room = this.blank(saved.code);
      Object.assign(room, {
        visible: saved.visible,
        locked: saved.locked,
        members: new Set(saved.members),
        removed: new Set(saved.removed),
        people: new Map(saved.people),
        ...(saved.name !== undefined ? { name: saved.name } : {}),
        ...(saved.passcodeHash !== undefined ? { passcodeHash: Buffer.from(saved.passcodeHash, "hex") } : {}),
      });
      this.rooms.set(room.code, room);
    }
  }

  private save(): void {
    this.managed?.save(
      [...this.rooms.values()].map((room) => ({
        code: room.code,
        ...(room.name !== undefined ? { name: room.name } : {}),
        visible: room.visible,
        locked: room.locked,
        ...(room.passcodeHash !== undefined ? { passcodeHash: room.passcodeHash.toString("hex") } : {}),
        members: [...room.members].slice(-MEMBERS_MAX),
        removed: [...room.removed],
        people: [...room.people],
      })),
    );
  }

  private blank(code: string): Room {
    return {
      code,
      peers: new Map(),
      locked: false,
      members: new Set(),
      people: new Map(),
      removed: new Set(),
      visible: false,
      listingId: randomBytes(8).toString("hex"),
      admitted: new Map(),
    };
  }

  /** A signed-in admin's connection, on a server that has an admin. */
  private isAdminPeer(peer: RoomPeer): boolean {
    return peer.adminToken !== undefined && this.managed?.isAdmin(peer.adminToken) === true;
  }

  /**
   * The admin makes a room: with the code given (to bring back one people
   * already use), or a new one.
   */
  createRoom(
    code?: string,
    name?: string,
  ): { ok: true; room: Room } | { ok: false; code: "bad-code" | "bad-request" | "room-exists" | "room-capacity"; message: string } {
    if (code !== undefined && !validRoomCode(code)) {
      return { ok: false, code: "bad-code", message: "room code must be 6 characters" };
    }
    if (name !== undefined && !validRoomName(name)) {
      return { ok: false, code: "bad-request", message: `room name must be 1–${ROOM_NAME_MAX} characters` };
    }
    if (code !== undefined && this.rooms.has(code)) {
      return { ok: false, code: "room-exists", message: "there is already a room with that code" };
    }
    if (this.rooms.size >= MAX_ROOMS) return { ok: false, code: "room-capacity", message: "too many rooms" };
    let fresh = code ?? this.roomId();
    while (code === undefined && this.rooms.has(fresh)) fresh = this.roomId();
    const room = this.blank(fresh);
    if (name !== undefined) room.name = name.trim();
    this.deleted.delete(fresh);
    this.rooms.set(fresh, room);
    this.save();
    return { ok: true, room };
  }

  /** Every room, for the admin: by name, then code. */
  adminRooms(): AdminRoom[] {
    return [...this.rooms.values()]
      .map((room) => ({
        code: room.code,
        name: room.name ?? null,
        people: this.liveRoster(room).length,
        visible: room.visible,
        locked: room.locked,
        passcode: room.passcodeHash !== undefined,
      }))
      .sort((a, b) => (a.name ?? "\uffff").localeCompare(b.name ?? "\uffff") || a.code.localeCompare(b.code));
  }

  /** The admin changes a room from outside it. Nothing changes if any value is bad. */
  updateRoom(code: string, change: RoomChange): { ok: true; room: Room } | { ok: false; code: "no-room" | "bad-request"; message: string } {
    const room = this.rooms.get(code);
    if (!room) return { ok: false, code: "no-room", message: "there is no room with that code" };
    const { name, visible, locked, passcode } = change;
    if (name !== undefined && name !== null && !validRoomName(name)) {
      return { ok: false, code: "bad-request", message: `room name must be 1–${ROOM_NAME_MAX} characters` };
    }
    if (passcode !== undefined && passcode !== null && !validPasscode(passcode)) {
      return { ok: false, code: "bad-request", message: "passcode must be 4–32 characters" };
    }
    if (name !== undefined) room.name = name === null ? undefined : name.trim();
    if (visible !== undefined) room.visible = visible;
    if (locked !== undefined) room.locked = locked;
    if (passcode !== undefined) room.passcodeHash = passcode === null ? undefined : hashPasscode(passcode);
    this.save();
    return { ok: true, room };
  }

  /** The admin ends a room; the server layer tells and disconnects whoever is in it. */
  removeRoom(code: string): Room | null {
    const room = this.rooms.get(code);
    if (!room) return null;
    this.end(room);
    return room;
  }

  private end(room: Room): void {
    this.deleted.add(room.code);
    if (this.deleted.size > DELETED_MAX) this.deleted.delete(this.deleted.values().next().value!);
    this.forget(room.code);
    this.save();
  }

  /** A connection already in a room signs in as admin. */
  claimAdmin(id: string, token: string): Room | null {
    const hit = this.find(id);
    if (!hit || this.managed?.isAdmin(token) !== true) return null;
    hit.peer.adminToken = token;
    return hit.room;
  }

  all(): Room[] {
    return [...this.rooms.values()];
  }

  /** Rooms with a connection that joined as admin: their state changes when a sign-in ends. */
  roomsWithAdmins(): Room[] {
    return [...this.rooms.values()].filter((room) => [...room.peers.values()].some((peer) => peer.adminToken !== undefined));
  }

  /** The people whose names the room is holding for them: those of its remembered members who have a PIN. */
  private reservers(room: Room | undefined, nick: string): Person[] {
    const lower = nick.toLowerCase();
    const found = new Set<Person>();
    for (const [pid, name] of room?.people ?? []) {
      if (name.toLowerCase() !== lower) continue;
      const person = this.people.ofPid(pid);
      if (person) found.add(person);
    }
    return [...found];
  }

  /** Decides who this browser is before any of the room's rules are applied. Changes nothing but the PIN tries. */
  private identify(
    room: Room | undefined,
    nick: string,
    pid: string,
    identity: Identity,
    address: string,
  ): { ok: true; who: Who } | Refusal {
    const mine = this.people.known(pid, identity.key);
    const holders = this.reservers(room, nick);
    if (mine && (holders.length === 0 || holders.includes(mine))) return { ok: true, who: { kind: "known", person: mine } };
    // A profile id that is someone's takes their PIN, whatever name it comes with, and cannot be carried
    // over to another person's name.
    const owner = mine ? undefined : this.people.ofPid(pid);
    if (owner && holders.length > 0 && !holders.includes(owner)) return NICK_TAKEN;
    const candidates = owner ? [owner] : holders;
    if (candidates.length === 0) return { ok: true, who: { kind: "new" } };
    const checked = this.people.check(candidates, identity.pin, address);
    return checked.ok ? { ok: true, who: { kind: "pin", person: checked.person } } : checked;
  }

  /** The identity keys of everything this person joins from, this browser included. */
  private keysOf(who: Who | undefined, key: string): Set<string> {
    const keys = new Set([key]);
    if (who && who.kind !== "new") for (const device of who.person.devices) keys.add(identityKey("", device.pid));
    return keys;
  }

  /**
   * Join an existing room by code. Without an admin, the first person to
   * arrive with a new code creates the room and owns it; with one, an unknown
   * code is refused (see createRoom).
   *
   * With an `identity`, the browser has to be the person it says it is (see
   * `identify`). Admitting a person closes their other sessions in the room,
   * and only theirs; nothing is closed by a join that is refused.
   *
   * Room controls: a removed person is refused on every one of their
   * browsers. Someone who has never been in the room is refused while it is
   * locked, and needs the passcode when one is set. Members may always come
   * back, so a reconnect never fails on them.
   *
   * The creator owns the room whenever they are in it. `creator` is how their
   * browser says so: after a server restart the room is made again by whoever
   * reconnects first, and the first to say they made it gets it back.
   */
  join(
    code: string,
    id: string,
    nick: string,
    pid?: string,
    options: {
      passcode?: string;
      address?: string;
      admit?: string;
      creator?: boolean;
      adminToken?: string;
      device?: string;
      identity?: Identity;
    } = {},
  ): JoinResult {
    if (!validRoomCode(code)) {
      return { ok: false, code: "bad-code", message: "room code must be 6 characters" };
    }
    if (this.deleted.has(code)) {
      return { ok: false, code: "room-deleted", message: "the room was deleted" };
    }
    const key = identityKey(nick, pid);
    const address = options.address ?? "";
    const identity = pid === undefined ? undefined : options.identity;
    // The admin comes in whatever the room's controls say.
    const admin = options.adminToken !== undefined && this.managed?.isAdmin(options.adminToken) === true;
    let room = this.rooms.get(code);
    // Everyone left and nothing keeps the room: it is gone, so the next joiner
    // starts it afresh.
    if (room && this.dropIfOver(room)) room = undefined;
    if (!room && this.managed) return { ok: false, code: "no-room", message: "there is no room with that code" };
    let who: Who | undefined;
    if (identity) {
      const found = this.identify(room, nick, pid!, identity, address);
      if (!found.ok) return found;
      who = found.who;
    }
    const own = this.keysOf(who, key);
    const isOwn = (other: string): boolean => own.has(other);
    if (room) {
      if (admin) {
        for (const mine of own) room.removed.delete(mine);
      } else if ([...own].some((mine) => room!.removed.has(mine))) {
        return REMOVED;
      }
      if (!admin && ![...own].some((mine) => room!.members.has(mine))) {
        if (room.locked) return LOCKED;
        // A valid approval token stands in for the passcode, once. A locked
        // room has already refused above, and capacity is still checked below.
        if (room.passcodeHash && !this.validAdmit(room, key, options.admit)) {
          const denied = this.checkPasscode(room, options.passcode, address);
          if (denied) return denied;
        }
      }
    } else {
      if (this.rooms.size >= MAX_ROOMS) {
        return { ok: false, code: "room-capacity", message: "too many active rooms" };
      }
      // Kept only if the join succeeds.
      room = this.blank(code);
      room.ownerKey = key;
      room.ownerNick = nick;
    }
    const live = [...room.peers.values()].filter((peer) => peer.alive && peer.id !== id);
    // The sessions that are this person's own, which this join replaces.
    const sameSession = (peer: RoomPeer): boolean => {
      if (identity) return isOwn(identityKey(peer.nick, peer.pid));
      return (pid !== undefined && peer.pid === pid) || peer.nick === nick;
    };
    // An IP can be shared by several people. If the operator explicitly limits
    // it, report that first so we never suggest a rename that cannot work.
    if (options.device !== undefined) {
      for (const peer of live) {
        if (peer.device !== options.device) continue;
        const reconnect = identity
          ? sameSession(peer)
          : pid !== undefined
            ? pid === peer.pid
            : peer.pid === undefined && peer.nick === nick;
        if (!reconnect) {
          return { ok: false, code: "address-in-use", message: "this address already has a session in this room" };
        }
      }
    }
    // Only two legacy clients without profile IDs can reconnect by name alone.
    for (const peer of live) {
      const theirs = identity ? !sameSession(peer) : peer.pid !== pid;
      if (theirs && peer.nick.toLowerCase() === nick.toLowerCase()) return NICK_TAKEN;
    }
    // Newer session takes over.
    const evictedIds = live.filter(sameSession).map((peer) => peer.id);
    if (room.peers.size - evictedIds.length >= ROOM_MAX_PEERS) {
      return { ok: false, code: "room-full", message: "the room is full" };
    }
    // Asked for last: nobody is made to choose a PIN for a join that would be refused anyway.
    if (identity && who?.kind === "new") {
      const refused =
        identity.newPin === undefined
          ? { ok: false as const, code: "pin-setup", message: "choose a PIN for this name" }
          : this.people.full
            ? { ok: false as const, code: "people-capacity", message: "the server holds too many names; ask the admin to reset one" }
            : null;
      if (refused) {
        const approved = room.admitted.get(key);
        if (approved && this.validAdmit(room, key, options.admit)) {
          approved.expires = Math.max(approved.expires, this.now() + ADMIT_WHILE_CHOOSING_MS);
        }
        return refused;
      }
    }

    // Admitted.
    if (identity && who) {
      if (who.kind === "new") this.people.create(nick, identity.newPin!, pid!, identity.key);
      else this.people.attach(who.person, nick, pid!, identity.key);
      this.people.save();
    }
    this.rooms.set(code, room);
    for (const evicted of evictedIds) room.peers.delete(evicted);
    room.emptiedAt = undefined;
    room.peers.set(id, {
      id,
      nick,
      ...(pid !== undefined ? { pid } : {}),
      alive: true,
      joinedAt: this.now(),
      ...(admin ? { adminToken: options.adminToken } : {}),
      ...(options.device !== undefined ? { device: options.device } : {}),
      ...(identity ? { key: identity.key } : {}),
    });
    room.members.add(key);
    if (pid !== undefined) {
      room.people.delete(pid);
      room.people.set(pid, nick);
      if (room.people.size > PEOPLE_MAX) room.people.delete(room.people.keys().next().value!);
    }
    room.admitted.delete(key);
    if (!this.managed) {
      // Ownership follows the person to another of their browsers.
      if (room.creatorKey !== undefined && isOwn(room.creatorKey)) room.creatorKey = key;
      if (room.ownerKey !== undefined && isOwn(room.ownerKey)) room.ownerKey = key;
      if (options.creator) room.creatorKey ??= key;
      if (room.creatorKey === key) room.ownerKey = key;
      if (room.ownerKey === key) {
        room.ownerLeftAt = undefined;
        room.ownerNick = nick;
      }
    }
    this.save();
    const roster: PeerInfo[] = this.liveRoster(room);
    return evictedIds.length > 0
      ? { ok: true, self: { id, nick }, peers: roster, changed: true, takeover: { evictedIds } }
      : { ok: true, self: { id, nick }, peers: roster, changed: true };
  }

  /** A person replaces their PIN from a browser already in a room as them. Null when `id` is not in one. */
  changePin(id: string, pin: string, newPin: string, address: string): "ok" | "pin-wrong" | "pin-locked-out" | null {
    const peer = this.find(id)?.peer;
    if (!peer?.pid || !peer.key) return null;
    const person = this.people.known(peer.pid, peer.key);
    return person ? this.people.changePin(person, pin, newPin, address) : null;
  }

  /** Every name with a PIN, for the admin. One row for each, by name. */
  adminPeople(): AdminPerson[] {
    return this.people
      .all()
      .map((p) => ({ name: p.name, browsers: p.devices.length, seen: Math.max(0, ...p.devices.map((d) => d.seen)) }))
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || b.seen - a.seen);
  }

  /**
   * The admin frees a name: everyone called that, or remembered under it by a
   * room, loses their PIN and browsers, so the next to use it chooses a new
   * one. Returns the connected sessions that were theirs, for the server layer
   * to disconnect, or null when nobody has the name.
   */
  resetName(name: string): string[] | null {
    const gone = new Set<Person>(this.people.all().filter((p) => p.name.toLowerCase() === name.toLowerCase()));
    for (const room of this.rooms.values()) for (const person of this.reservers(room, name)) gone.add(person);
    if (gone.size === 0) return null;
    const sessions: string[] = [];
    for (const room of this.rooms.values()) {
      for (const peer of room.peers.values()) {
        const person = peer.pid !== undefined ? this.people.ofPid(peer.pid) : undefined;
        if (person && gone.has(person)) sessions.push(peer.id);
      }
    }
    this.people.remove(gone);
    return sessions;
  }

  private validAdmit(room: Room, key: string, token: string | undefined): boolean {
    const entry = room.admitted.get(key);
    if (!entry || token === undefined || entry.expires <= this.now()) return false;
    const given = Buffer.from(token, "utf8");
    const want = Buffer.from(entry.token, "utf8");
    return given.length === want.length && timingSafeEqual(given, want);
  }

  /**
   * A person who has not joined asks the members of a listed room to let them
   * in. The room is found by its listing id, never its code. Refused when the
   * room is not listed, closed (locked), full, or has barred this profile; and
   * when this profile was just denied, when this address is asking too often,
   * or when the room already holds too many open requests.
   */
  requestJoin(
    listingId: string,
    requesterId: string,
    nick: string,
    pid: string | undefined,
    address: string,
    identity?: Identity,
  ): RequestResult {
    const now = this.now();
    // Every attempt counts towards the address limit, so probing ids is bounded too.
    const times = (this.requestTimes.get(address) ?? []).filter((t) => now - t < REQUEST_WINDOW_MS);
    if (times.length >= (this.options.requestsPerAddress ?? REQUESTS_PER_ADDRESS)) {
      this.requestTimes.set(address, times);
      return { ok: false, code: "request-rate", message: "too many requests; wait a minute" };
    }
    times.push(now);
    this.requestTimes.set(address, times);

    let room: Room | undefined;
    for (const candidate of this.rooms.values()) {
      if (candidate.listingId === listingId && candidate.visible && this.liveRoster(candidate).length > 0) {
        room = candidate;
        break;
      }
    }
    if (!room) return { ok: false, code: "request-unavailable", message: "that room is not available" };
    const key = identityKey(nick, pid);
    // A name that is someone's takes their PIN before members are asked anything.
    let who: Who | undefined;
    if (identity && pid !== undefined) {
      const found = this.identify(room, nick, pid, identity, address);
      if (!found.ok) {
        // Being asked for the PIN is not one of the person's requests.
        if (found.code === "pin-required") times.pop();
        return found;
      }
      who = found.who;
    }
    const own = this.keysOf(who, key);
    if ([...own].some((mine) => room.removed.has(mine))) return REMOVED;
    if (room.locked) return LOCKED;
    const live = this.liveRoster(room).length;
    if (live >= ROOM_MAX_PEERS) return { ok: false, code: "room-full", message: "the room is full" };
    for (const peer of room.peers.values()) {
      if (peer.alive && identityKey(peer.nick, peer.pid) === key) {
        return { ok: false, code: "already-member", message: "you are already in this room" };
      }
    }
    // A join under a member's name evicts that member (duplicate-tab rule), and
    // members would see a stranger's prompt that looks like one of their own.
    // So a different profile cannot ask under a name someone in the room has.
    const lower = nick.toLowerCase();
    for (const peer of room.peers.values()) {
      if (peer.alive && peer.nick.toLowerCase() === lower && !own.has(identityKey(peer.nick, peer.pid))) return NICK_TAKEN;
    }
    const until = this.denied.get(`${room.code}|${key}`);
    if (until !== undefined && until > now) {
      return { ok: false, code: "request-cooldown", message: "the room said no; try again later" };
    }
    let inRoom = 0;
    for (const open of this.pending.values()) {
      if (open.requesterId === requesterId || (open.code === room.code && open.key === key)) {
        return { ok: false, code: "request-pending", message: "you already have a request open" };
      }
      if (open.code === room.code) inRoom++;
    }
    if (inRoom >= MAX_PENDING_PER_ROOM) {
      return { ok: false, code: "request-limit", message: "this room has too many requests waiting" };
    }
    const request: PendingRequest = {
      id: randomBytes(8).toString("hex"),
      code: room.code,
      key,
      nick,
      ...(pid !== undefined ? { pid } : {}),
      requesterId,
      createdAt: now,
    };
    this.pending.set(request.id, request);
    return { ok: true, request, room };
  }

  /** Open requests for a room, oldest first: shown to a member who joins later. */
  pendingFor(code: string): PendingRequest[] {
    return [...this.pending.values()].filter((r) => r.code === code).sort((a, b) => a.createdAt - b.createdAt);
  }

  /** The requester withdraws, or their socket closed. Null when they had nothing open. */
  cancelRequest(requesterId: string): { request: PendingRequest; room: Room | undefined } | null {
    for (const request of this.pending.values()) {
      if (request.requesterId === requesterId) {
        this.pending.delete(request.id);
        return { request, room: this.rooms.get(request.code) };
      }
    }
    return null;
  }

  /**
   * A live member of the request's room answers it. The first answer wins; a
   * later one finds the request gone. Approval is re-checked against the room
   * as it is now: if it was locked or filled up meanwhile, the request ends
   * as `closed` instead of handing out a token that could not be used.
   */
  decide(memberId: string, requestId: string, approve: boolean): DecideResult {
    const hit = this.find(memberId);
    if (!hit) return { ok: false, code: "not-in-room", message: "you are not in a room" };
    const request = this.pending.get(requestId);
    if (!request || request.code !== hit.room.code) {
      return { ok: false, code: "request-gone", message: "that request is no longer open" };
    }
    this.pending.delete(request.id);
    const room = hit.room;
    if (!approve) {
      this.denied.set(`${room.code}|${request.key}`, this.now() + DENY_COOLDOWN_MS);
      return { ok: true, request, room, outcome: "denied" };
    }
    if (room.locked || this.liveRoster(room).length >= ROOM_MAX_PEERS || room.removed.has(request.key)) {
      return { ok: true, request, room, outcome: "closed" };
    }
    const token = randomBytes(16).toString("hex");
    room.admitted.set(request.key, { token, expires: this.now() + ADMIT_TTL_MS });
    return { ok: true, request, room, outcome: "approved", token };
  }

  /**
   * Ends requests that ran out of time or whose room is gone, and forgets
   * expired tokens, cooldowns and rate-limit entries. Call on the sweep timer.
   */
  expireRequests(): { request: PendingRequest; room: Room | undefined; outcome: "expired" | "closed" }[] {
    const now = this.now();
    const ended: { request: PendingRequest; room: Room | undefined; outcome: "expired" | "closed" }[] = [];
    for (const request of [...this.pending.values()]) {
      const room = this.rooms.get(request.code);
      if (!room || room.peers.size === 0) {
        // Nobody is there to answer, even if the room is being held for a moment.
        this.pending.delete(request.id);
        ended.push({ request, room, outcome: "closed" });
      } else if (now - request.createdAt >= REQUEST_TTL_MS) {
        this.pending.delete(request.id);
        ended.push({ request, room, outcome: "expired" });
      }
    }
    for (const room of this.rooms.values()) {
      for (const [key, entry] of room.admitted) if (entry.expires <= now) room.admitted.delete(key);
    }
    for (const [key, until] of this.denied) if (until <= now) this.denied.delete(key);
    for (const [address, times] of this.requestTimes) {
      const recent = times.filter((t) => now - t < REQUEST_WINDOW_MS);
      if (recent.length === 0) this.requestTimes.delete(address);
      else this.requestTimes.set(address, recent);
    }
    return ended;
  }

  private checkPasscode(
    room: Room,
    passcode: string | undefined,
    address: string,
  ): Extract<JoinResult, { ok: false }> | null {
    const failureKey = `${room.code}|${address}`;
    const now = this.now();
    const recent = (this.passcodeFailures.get(failureKey) ?? []).filter((t) => now - t < PASSCODE_WINDOW_MS);
    if (recent.length >= PASSCODE_ATTEMPTS) {
      this.passcodeFailures.set(failureKey, recent);
      return { ok: false, code: "passcode-locked-out", message: "too many wrong passcodes; wait a minute" };
    }
    if (passcode === undefined || passcode.trim().length === 0) {
      return { ok: false, code: "passcode-required", message: "this room needs a passcode" };
    }
    if (!timingSafeEqual(hashPasscode(passcode), room.passcodeHash!)) {
      recent.push(now);
      this.passcodeFailures.set(failureKey, recent);
      return { ok: false, code: "passcode-wrong", message: "wrong passcode" };
    }
    this.passcodeFailures.delete(failureKey);
    return null;
  }

  remove(id: string): { room: Room; changed: boolean } | null {
    for (const room of this.rooms.values()) {
      const peer = room.peers.get(id);
      if (peer) {
        room.peers.delete(id);
        this.noteOwnerLeft(room, peer);
        if (room.peers.size === 0) room.emptiedAt = this.now();
        return { room, changed: true };
      }
    }
    return null;
  }

  /** Start the owner's grace period when their last connection goes. */
  private noteOwnerLeft(room: Room, peer: RoomPeer): void {
    if (this.managed) return;
    if (room.ownerKey !== identityKey(peer.nick, peer.pid)) return;
    if (this.ownerPeer(room)) return; // another tab of the owner is still here
    room.ownerLeftAt ??= this.now();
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
    return [...room.peers.values()].filter((p) => p.alive).map(({ id, nick, pid }) => ({ id, nick, ...(pid !== undefined ? { pid } : {}) }));
  }

  roomOf(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  private ownerPeer(room: Room): RoomPeer | undefined {
    for (const peer of room.peers.values()) {
      if (!peer.alive) continue;
      if (this.managed ? this.isAdminPeer(peer) : identityKey(peer.nick, peer.pid) === room.ownerKey) return peer;
    }
    return undefined;
  }

  /** Controls state for the room, as broadcast to its peers. */
  state(room: Room): RoomState {
    return {
      owner: this.ownerPeer(room)?.id ?? null,
      locked: room.locked,
      passcode: room.passcodeHash !== undefined,
      name: room.name ?? null,
      visible: room.visible,
      members: [...room.people].map(([pid, nick]) => ({ pid, nick })),
      removed: [...room.removed].filter((key) => key.startsWith("pid:")).map((key) => key.slice(4)),
    };
  }

  /** Owner sets the nearby-rooms name; null goes back to the default ("<owner>'s room"). */
  setName(id: string, name: string | null): ControlResult {
    if (name !== null && !validRoomName(name)) {
      return { ok: false, code: "bad-request", message: `room name must be 1–${ROOM_NAME_MAX} characters` };
    }
    const owned = this.ownedBy(id);
    if (owned.ok) {
      owned.room.name = name === null ? undefined : name.trim();
      this.save();
    }
    return owned;
  }

  /** Owner lists or unlists the room. A room with no name is listed under the default one. */
  setVisible(id: string, visible: boolean): ControlResult {
    const owned = this.ownedBy(id);
    if (owned.ok) {
      owned.room.visible = visible;
      this.save();
    }
    return owned;
  }

  /** The name a listed room shows: the owner's choice, else "<owner nick>'s room". */
  displayName(room: Room): string {
    if (room.name !== undefined) return room.name;
    const fallback = this.managed ? "Unnamed room" : `${room.ownerNick ?? "Someone"}'s room`;
    return [...fallback].slice(0, ROOM_NAME_MAX).join("");
  }

  /**
   * The nearby-rooms list: visible rooms that still have a live member, by
   * name. Carries the listing id, never the room code or any member's nick.
   */
  listing(): RoomListing[] {
    const out: RoomListing[] = [];
    for (const room of this.rooms.values()) {
      if (!room.visible) continue;
      const count = this.liveRoster(room).length;
      if (count === 0) continue;
      out.push({
        id: room.listingId,
        name: this.displayName(room),
        count,
        capacity: ROOM_MAX_PEERS,
        state: room.locked ? "closed" : count >= ROOM_MAX_PEERS ? "full" : "open",
      });
    }
    out.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id));
    return out.slice(0, DISCOVERY_LIST_MAX);
  }

  /** The room `id` is in, if `id` is a live peer there and its owner. */
  private ownedBy(id: string): ControlResult {
    const hit = this.find(id);
    if (!hit) return { ok: false, code: "not-in-room", message: "you are not in a room" };
    const owner = this.managed ? this.isAdminPeer(hit.peer) : this.ownerPeer(hit.room)?.id === id;
    if (!owner) {
      return { ok: false, code: "not-owner", message: "only the room owner can do that" };
    }
    return { ok: true, room: hit.room };
  }

  /**
   * Owner ends the room. Returns it with everyone still listed, for the server
   * layer to tell and disconnect them.
   */
  deleteRoom(id: string): ControlResult {
    const owned = this.ownedBy(id);
    if (!owned.ok) return owned;
    this.end(owned.room);
    return owned;
  }

  setLocked(id: string, locked: boolean): ControlResult {
    const owned = this.ownedBy(id);
    if (owned.ok) {
      owned.room.locked = locked;
      this.save();
    }
    return owned;
  }

  setPasscode(id: string, passcode: string | null): ControlResult {
    if (passcode !== null && !validPasscode(passcode)) {
      return { ok: false, code: "bad-request", message: "passcode must be 4–32 characters" };
    }
    const owned = this.ownedBy(id);
    if (owned.ok) {
      owned.room.passcodeHash = passcode === null ? undefined : hashPasscode(passcode);
      this.save();
    }
    return owned;
  }

  /**
   * Owner removes `targetId`. The target's identity is barred from rejoining
   * while the room exists; the server layer closes the target's socket.
   */
  removePeer(id: string, targetId: string): ControlResult {
    const owned = this.ownedBy(id);
    if (!owned.ok) return owned;
    const target = owned.room.peers.get(targetId);
    if (!target || !target.alive || targetId === id) {
      return { ok: false, code: "unknown-peer", message: "no such peer" };
    }
    const key = identityKey(target.nick, target.pid);
    if (key === owned.room.ownerKey || this.isAdminPeer(target)) return { ok: false, code: "unknown-peer", message: "no such peer" };
    // Every browser of theirs goes with this one.
    const person = target.pid !== undefined ? this.people.ofPid(target.pid) : undefined;
    for (const pid of [target.pid, ...(person?.devices.map((d) => d.pid) ?? [])]) {
      if (pid === undefined) continue;
      owned.room.removed.add(identityKey("", pid));
      owned.room.members.delete(identityKey("", pid));
      owned.room.people.delete(pid);
    }
    owned.room.removed.add(key);
    owned.room.members.delete(key);
    owned.room.peers.delete(targetId);
    this.save();
    return owned;
  }

  /**
   * Drop dead peers and rooms with no live members, and hand ownership on
   * once a departed owner's grace period is over. Call on a timer. Returns
   * the rooms whose roster or controls state changed.
   */
  sweep(): Room[] {
    const changed: Room[] = [];
    const now = this.now();
    for (const room of this.rooms.values()) {
      let dropped = false;
      for (const peer of room.peers.values()) {
        if (!peer.alive) {
          room.peers.delete(peer.id);
          this.noteOwnerLeft(room, peer);
          dropped = true;
        }
      }
      this.dropIfOver(room);
      let transferred = false;
      if (
        this.rooms.has(room.code) &&
        room.ownerLeftAt !== undefined &&
        now - room.ownerLeftAt >= OWNER_GRACE_MS &&
        !this.ownerPeer(room)
      ) {
        const heir = [...room.peers.values()]
          .filter((p) => p.alive)
          .sort((a, b) => a.joinedAt - b.joinedAt)[0];
        if (heir) {
          room.ownerKey = identityKey(heir.nick, heir.pid);
          room.ownerNick = heir.nick;
          room.ownerLeftAt = undefined;
          transferred = true;
        }
      }
      if ((dropped || transferred) && this.rooms.has(room.code)) changed.push(room);
      else if (dropped) {
        changed.push({
          code: room.code,
          peers: new Map(),
          locked: false,
          members: new Set(),
          people: new Map(),
          removed: new Set(),
          visible: false,
          listingId: room.listingId,
          admitted: new Map(),
        });
      }
    }
    return changed;
  }

  /** Forget an empty room, unless it has settings and was only just left. */
  private dropIfOver(room: Room): boolean {
    // A room the admin made stays until the admin deletes it.
    if (this.managed || room.peers.size > 0) return false;
    room.emptiedAt ??= this.now();
    const hasSettings =
      room.locked || room.passcodeHash !== undefined || room.visible || room.name !== undefined || room.removed.size > 0;
    if (hasSettings && this.now() - room.emptiedAt < EMPTY_ROOM_GRACE_MS) return false;
    this.forget(room.code);
    return true;
  }

  private forget(code: string): void {
    this.rooms.delete(code);
    for (const key of this.passcodeFailures.keys()) {
      if (key.startsWith(`${code}|`)) this.passcodeFailures.delete(key);
    }
    for (const key of this.denied.keys()) {
      if (key.startsWith(`${code}|`)) this.denied.delete(key);
    }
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
