// Wire protocol for the LAN signaling channel.
//
// The server routes connection setup traffic only (descriptions, ICE
// candidates, roster). Chat, file and status payloads never pass through it —
// they travel over WebRTC DataChannels established between browsers.

/** An application-level peer identity handed out by the server. */
export interface PeerInfo {
  id: string;
  nick: string;
  /**
   * The person's profile id, when they gave one. It stays the same when the
   * connection is lost and made again, which `id` does not.
   */
  pid?: string;
}

export interface JoinMessage {
  type: "join";
  room: string;
  nick: string;
  /** Wire protocol version the client speaks (plan §9 1.2). */
  pv: number;
  /**
   * Persistent browser-profile id (plan §8 identity). Lets a second tab in the
   * same browser profile take over even when the nickname changed. Required
   * since version 4, with `key` and `signature`; optional here only so that an
   * older client is told to reload rather than that its frame is bad.
   */
  pid?: string;
  /** The browser's device public key: raw P-256, base64. */
  key?: string;
  /** `key`'s signature over `joinProofText("join", challenge, room, pid)`, base64. */
  signature?: string;
  /** The PIN of the person whose name (or profile id) this browser is taking up. */
  pin?: string;
  /** The PIN chosen for a name nobody holds. */
  newPin?: string;
  /** Room passcode, needed only by a first-time joiner of a room that has one. */
  passcode?: string;
  /**
   * Admission token from `request-approved` (0.6). Takes the place of the
   * passcode, once, for the identity it was issued to.
   */
  admit?: string;
  /** This browser made the room, so it owns it whenever it is here. */
  creator?: boolean;
  /** Admin sign-in token (0.9): in this room, with the owner's controls. */
  admin?: string;
}

export interface LeaveMessage {
  type: "leave";
}

/** Relay only carries connection setup; `kind` is enforced server-side. */
export interface RelayMessage {
  type: "relay";
  to: string;
  kind: "sdp" | "ice";
  payload: unknown;
}

/** Room owner only: stop or allow joins by people who were never in the room. */
export interface RoomLockMessage {
  type: "room-lock";
  locked: boolean;
}

/** Room owner only: require a passcode from new joiners, or clear it (null). */
export interface RoomPasscodeMessage {
  type: "room-passcode";
  passcode: string | null;
}

/** Room owner only: remove a peer; that profile cannot rejoin while the room exists. */
export interface RoomRemoveMessage {
  type: "room-remove";
  peer: string;
}

/** Room owner only: end the room for everyone. Its code cannot be joined again. */
export interface RoomDeleteMessage {
  type: "room-delete";
}

/** Room owner only: set the name shown in the nearby-rooms list, or clear it (null). */
export interface RoomNameMessage {
  type: "room-name";
  name: string | null;
}

/** Room owner only: list the room (by name and count, never code) to people on this server. */
export interface RoomVisibleMessage {
  type: "room-visible";
  visible: boolean;
}

/** In a room: this connection has signed in as admin (0.9). */
export interface RoomAdminMessage {
  type: "room-admin";
  admin: string;
}

/** From a socket that has not joined: send the nearby-rooms list now and on every change. */
export interface DiscoverMessage {
  type: "discover";
}

/**
 * From a socket that has not joined (0.6): ask the members of a listed room to
 * let this person in. `listing` is the id from the nearby-rooms list.
 */
export interface RequestJoinMessage {
  type: "request-join";
  listing: string;
  nick: string;
  pid?: string;
  /** As in `join`; the signature is over `joinProofText("ask", challenge, listing, pid)`. */
  key?: string;
  signature?: string;
  /** Needed when the name belongs to someone and this browser is not one of theirs. */
  pin?: string;
}

/** In a room, from one of the person's own browsers: replace the PIN, giving the old one. */
export interface PinChangeMessage {
  type: "pin-change";
  pin: string;
  newPin: string;
}

/** The requester withdraws their pending request. Closing the socket does the same. */
export interface RequestCancelMessage {
  type: "request-cancel";
}

/** Any current member answers a pending request. The first answer wins. */
export interface RequestDecideMessage {
  type: "request-decide";
  id: string;
  approve: boolean;
}

export type ClientMessage =
  | JoinMessage
  | LeaveMessage
  | RelayMessage
  | RoomLockMessage
  | RoomPasscodeMessage
  | RoomDeleteMessage
  | RoomRemoveMessage
  | RoomNameMessage
  | RoomVisibleMessage
  | RoomAdminMessage
  | DiscoverMessage
  | RequestJoinMessage
  | RequestCancelMessage
  | RequestDecideMessage
  | PinChangeMessage;

/**
 * Sent once on every connection. Join and ask-to-join sign it, so a signature
 * taken from one connection says nothing on another.
 */
export interface ChallengeMessage {
  type: "challenge";
  challenge: string;
}

/** The answer to `pin-change`. Not an `error`: the session goes on either way. */
export interface PinChangedMessage {
  type: "pin-changed";
  result: "ok" | "pin-wrong" | "pin-locked-out";
}

export interface JoinedMessage extends PeerInfo {
  type: "joined";
  room: string;
  peers: PeerInfo[];
  /** Server wall-clock at join, for room-relative status expiry. */
  serverTime?: number;
}

export interface PeersMessage {
  type: "peers";
  peers: PeerInfo[];
}

export interface RelayForward {
  type: "relay";
  from: PeerInfo;
  kind: "sdp" | "ice";
  payload: unknown;
}

export interface ErrorMessage {
  type: "error";
  code: string;
  message: string;
}

/** Sent to a socket that lost its slot to a same-nick reconnect, then closed. */
export interface SessionTakenMessage {
  type: "session-taken";
  message: string;
}

/**
 * Room controls state, sent after every join and on every change. `owner` is
 * the owner's peer id while they are connected, else null (ownership is then
 * held for OWNER_GRACE_MS before passing to the longest-present member).
 */
export interface RoomStateMessage {
  type: "room";
  owner: string | null;
  locked: boolean;
  /** True when new joiners need a passcode. The passcode itself is never sent. */
  passcode: boolean;
  /**
   * The name the owner set for the nearby-rooms list, or null. Sent since
   * 0.6; optional here because a client may be talking to an older server.
   */
  name?: string | null;
  /** True while the room is listed to people on this server (0.6). */
  visible?: boolean;
  /** Everyone who has joined, connected or not. Optional: older servers send none. */
  members?: { pid: string; nick: string }[];
  /** Profile ids the owner removed from the room. */
  removed?: string[];
  /**
   * Whether this server offers the nearby-rooms list at all (the operator's
   * `ROOM_DISCOVERY`). The app shows the owner's listing controls only when
   * it is true, so an older server (no field) shows none.
   */
  discovery?: boolean;
  /** The admin's file size limit in bytes (0.9); absent means none. */
  maxFileBytes?: number;
}

/** One room in the nearby-rooms list. Deliberately carries no room code. */
export interface RoomListing {
  /** Opaque id, unrelated to the room code. Used to ask to join (0.6 phase B). */
  id: string;
  name: string;
  /** Live members. */
  count: number;
  capacity: number;
  /** `closed`: locked by the owner. `full`: at capacity. */
  state: "open" | "full" | "closed";
}

/** The whole current list, sent to a discovering socket on subscribe and on every change. */
export interface RoomsMessage {
  type: "rooms";
  rooms: RoomListing[];
}

/** To the requester: the request reached the room's members. */
export interface RequestSentMessage {
  type: "request-sent";
  id: string;
  /** How long the request stays open, in ms. */
  ttlMs: number;
}

/** To every member of the room: someone is asking to join. Sent again to a member who joins later. */
export interface JoinRequestMessage {
  type: "join-request";
  id: string;
  nick: string;
}

export type RequestOutcome = "approved" | "denied" | "cancelled" | "expired" | "closed";

/** To every member: a request is over, so prompts for it can close, and who decided. */
export interface JoinRequestResolvedMessage {
  type: "join-request-resolved";
  id: string;
  outcome: RequestOutcome;
  /** Nick of the member who approved or denied it. */
  by?: string;
}

/** To the requester: approved. Join with `room` and `admit` within the token's lifetime. */
export interface RequestApprovedMessage {
  type: "request-approved";
  id: string;
  room: string;
  token: string;
}

/** To the requester: not let in. `reason` is the outcome; a withdrawn request gets none. */
export interface RequestDeniedMessage {
  type: "request-denied";
  id: string;
  reason: Exclude<RequestOutcome, "approved" | "cancelled">;
}

export type ServerMessage =
  | ChallengeMessage
  | PinChangedMessage
  | JoinedMessage
  | PeersMessage
  | RelayForward
  | ErrorMessage
  | SessionTakenMessage
  | RoomStateMessage
  | RoomsMessage
  | RequestSentMessage
  | JoinRequestMessage
  | JoinRequestResolvedMessage
  | RequestApprovedMessage
  | RequestDeniedMessage;

/** Bump when a change breaks the wire contract; clients gate on this. */
export const PROTOCOL_VERSION = 4;

/** A PIN is six digits. */
export const PIN_PATTERN = /^\d{6}$/;
/** Wrong PINs for one person, or from one address, inside PIN_WINDOW_MS before both wait that long. */
export const PIN_ATTEMPTS = 5;
export const PIN_ATTEMPTS_PER_ADDRESS = 20;
export const PIN_WINDOW_MS = 15 * 60_000;
/** Browsers one person can have; the one unused longest is dropped. */
export const DEVICES_PER_PERSON = 10;
/** People the server holds, so that joining cannot grow its file without bound. */
export const PEOPLE_CAPACITY = 2000;
/** Longest base64 public key or signature accepted (both are 88 characters for P-256). */
export const PROOF_MAX = 128;

/**
 * What a browser signs to show it holds its device key. `target` is the room
 * code for a join and the listing id for a request to join, and `kind` keeps
 * one from being used as the other.
 */
export function joinProofText(kind: "join" | "ask", challenge: string, target: string, pid: string): string {
  return JSON.stringify([`lanchat.${kind}.v1`, challenge, target, pid]);
}

export const ROOM_CODE_LENGTH = 6;
/** A-Z and 2-9: unambiguous when read aloud or scribbled on paper. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
/** nicks <= 32 chars per plan §Bounds. */
export const NICK_MAX = 32;
export const ROOM_MAX_PEERS = 100;
/** Guard against runaway room creation. */
export const MAX_ROOMS = 200;

/**
 * Per-connection data-frame throttle (plan §9 1.2 "origin/payload checks +
 * throttling"). Sliding 10 s window; over-limit frames are dropped with one
 * `throttled` error per violating window. A violating window starts at the
 * first dropped frame and lasts FRAME_WINDOW_MS, so one burst counts once.
 */
export const FRAME_WINDOW_MS = 10_000;
export const FRAME_LIMIT = 120;
/**
 * Frames of every kind in one window. Joining a full room sends one description and a few
 * network addresses to each of the others, a few hundred frames at once, so signaling relays
 * get a much higher allowance than anything else; everything but a relay stays under FRAME_LIMIT.
 */
export const RELAY_FRAME_LIMIT = 1200;
/** Closes the connection (1008) after this many violating windows. */
export const FRAME_VIOLATION_LIMIT = 5;

/**
 * Largest single signaling frame the server accepts (ws `maxPayload`). The
 * biggest legitimate frame is a relayed SDP offer/answer: a few KiB of SDP,
 * JSON-escaped. ICE candidates are well under 1 KiB. 64 KiB leaves >10x
 * headroom; anything larger closes the socket with 1009 (message too big).
 */
export const MAX_FRAME_BYTES = 64 * 1024;

/**
 * Open signaling sockets allowed per remote address. A pilot device runs one
 * socket per tab, so 16 covers several tabs plus reconnect overlap while
 * keeping one misbehaving host from exhausting the server.
 */
export const MAX_CONNECTIONS_PER_IP = 16;

/** Room passcode bounds (characters, after trimming). */
export const PASSCODE_MIN = 4;
export const PASSCODE_MAX = 32;
/** Wrong passcodes allowed per address and room inside PASSCODE_WINDOW_MS. */
export const PASSCODE_ATTEMPTS = 5;
export const PASSCODE_WINDOW_MS = 60_000;
/**
 * How long a disconnected owner keeps ownership. Matches the client's
 * reconnect window, so a Wi-Fi blip does not hand the room to someone else.
 */
export const OWNER_GRACE_MS = 30_000;
/**
 * How long an emptied room that has owner settings (lock, passcode, name,
 * listing, removed people) is kept, so that someone alone in it can refresh
 * the page and find it as it was. A room without settings goes at once.
 */
export const EMPTY_ROOM_GRACE_MS = 30_000;

/** Room name bounds (characters, after trimming). */
export const ROOM_NAME_MAX = 40;
/** Most rooms sent in one nearby-rooms list. */
export const DISCOVERY_LIST_MAX = 50;
/** Updates to the list are coalesced for this long, so a busy room cannot spam subscribers. */
export const DISCOVERY_BATCH_MS = 250;

/** How long a join request stays open. */
export const REQUEST_TTL_MS = 120_000;
/** How long an approval token stays valid. */
export const ADMIT_TTL_MS = 60_000;
/** After a denial the same profile cannot ask the same room again for this long. */
export const DENY_COOLDOWN_MS = 300_000;
/** Open requests one room can hold. */
export const MAX_PENDING_PER_ROOM = 5;
/** Requests one address can make inside REQUEST_WINDOW_MS. */
export const REQUESTS_PER_ADDRESS = 3;
export const REQUEST_WINDOW_MS = 60_000;

/** Join errors that end the attempt; the client must not auto-retry them. */
export const FATAL_JOIN_ERRORS = [
  "room-full",
  "room-capacity",
  "bad-code",
  "version-mismatch",
  "room-locked",
  "passcode-required",
  "passcode-wrong",
  "passcode-locked-out",
  "removed",
  "room-deleted",
  "no-room",
  "nick-taken",
  "address-in-use",
  "pin-setup",
  "pin-reset",
  "pin-required",
  "pin-wrong",
  "pin-locked-out",
  "identity-invalid",
  "people-capacity",
] as const;

export function validPasscode(passcode: unknown): passcode is string {
  if (typeof passcode !== "string") return false;
  const length = [...passcode.trim()].length;
  return length >= PASSCODE_MIN && length <= PASSCODE_MAX && !/[\u0000-\u001f\u007f]/.test(passcode);
}

/** Control and bidirectional-override characters, which could spoof a name. */
const NAME_FORBIDDEN = /[\u0000-\u001f\u007f‪-‮⁦-⁩]/;

export function validRoomName(name: unknown): name is string {
  if (typeof name !== "string") return false;
  const length = [...name.trim()].length;
  return length >= 1 && length <= ROOM_NAME_MAX && !NAME_FORBIDDEN.test(name);
}

/** The app name an admin can set (0.9). */
export const APP_NAME_MAX = 30;
/** Longest logo data URL, in characters; the same budget as a sticker. */
export const LOGO_MAX = 48_000;
/** Raster images only: SVG can carry scripts. */
const LOGO_PATTERN = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export function validAppName(name: unknown): name is string {
  if (typeof name !== "string") return false;
  const length = [...name.trim()].length;
  return length >= 1 && length <= APP_NAME_MAX && !NAME_FORBIDDEN.test(name);
}

export function validLogo(logo: unknown): logo is string {
  return typeof logo === "string" && logo.length <= LOGO_MAX && LOGO_PATTERN.test(logo);
}

/** The file size limits an admin can pick (0.9), in MiB. */
export const FILE_LIMITS_MIB = [10, 25, 100, 500, 2048] as const;

export function validFileLimit(bytes: unknown): bytes is number {
  return FILE_LIMITS_MIB.some((mib) => bytes === mib * 1024 * 1024);
}

export function codeAlphabet(): string {
  return CODE_ALPHABET;
}

export function generateRoomCode(): string {
  let code = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    const idx = Math.floor(Math.random() * CODE_ALPHABET.length);
    code += CODE_ALPHABET[idx];
  }
  return code;
}

export function validNick(nick: unknown): nick is string {
  return typeof nick === "string" && nick.trim().length > 0 && nick.trim().length <= NICK_MAX;
}

export function validRoomCode(room: unknown): room is string {
  if (typeof room !== "string") return false;
  return room.length === ROOM_CODE_LENGTH && /^[A-Z0-9]+$/.test(room);
}

const validPin = (value: unknown): value is string | undefined =>
  value === undefined || (typeof value === "string" && PIN_PATTERN.test(value));

const validProofPart = (value: unknown): value is string | undefined =>
  value === undefined || (typeof value === "string" && value.length > 0 && value.length <= PROOF_MAX);

/** True when `value` parses as a ClientMessage, else null to close cleanly. */
export function parseClientMessage(value: unknown): ClientMessage | null {
  if (value === null || typeof value !== "object") return null;
  const msg = value as Partial<ClientMessage>;
  switch (msg.type) {
    case "join": {
      const join = msg as JoinMessage;
      if (!validRoomCode(join.room) || !validNick(join.nick)) return null;
      if (typeof join.pv !== "number" || !Number.isInteger(join.pv)) return null;
      if (
        join.pid !== undefined &&
        (typeof join.pid !== "string" || join.pid.length === 0 || join.pid.length > 64)
      ) {
        return null;
      }
      if (join.passcode !== undefined && (typeof join.passcode !== "string" || join.passcode.length > 128)) {
        return null;
      }
      if (join.admit !== undefined && (typeof join.admit !== "string" || join.admit.length === 0 || join.admit.length > 64)) {
        return null;
      }
      if (!validProofPart(join.key) || !validProofPart(join.signature)) return null;
      if (!validPin(join.pin) || !validPin(join.newPin)) return null;
      if (join.creator !== undefined && typeof join.creator !== "boolean") return null;
      if (join.admin !== undefined && (typeof join.admin !== "string" || join.admin.length === 0 || join.admin.length > 128)) {
        return null;
      }
      return {
        type: "join",
        room: join.room,
        nick: join.nick.trim(),
        pv: join.pv,
        ...(join.pid !== undefined ? { pid: join.pid } : {}),
        ...(join.key !== undefined ? { key: join.key } : {}),
        ...(join.signature !== undefined ? { signature: join.signature } : {}),
        ...(join.pin !== undefined ? { pin: join.pin } : {}),
        ...(join.newPin !== undefined ? { newPin: join.newPin } : {}),
        ...(join.passcode !== undefined ? { passcode: join.passcode } : {}),
        ...(join.creator ? { creator: true } : {}),
        ...(join.admit !== undefined ? { admit: join.admit } : {}),
        ...(join.admin !== undefined ? { admin: join.admin } : {}),
      };
    }
    case "room-lock": {
      const lock = msg as RoomLockMessage;
      if (typeof lock.locked !== "boolean") return null;
      return { type: "room-lock", locked: lock.locked };
    }
    case "room-passcode": {
      const set = msg as RoomPasscodeMessage;
      if (set.passcode !== null && !validPasscode(set.passcode)) return null;
      return { type: "room-passcode", passcode: set.passcode === null ? null : set.passcode.trim() };
    }
    case "room-delete":
      return { type: "room-delete" };
    case "room-remove": {
      const remove = msg as RoomRemoveMessage;
      if (typeof remove.peer !== "string" || remove.peer.length === 0 || remove.peer.length > 64) return null;
      return { type: "room-remove", peer: remove.peer };
    }
    case "room-name": {
      const set = msg as RoomNameMessage;
      if (set.name !== null && !validRoomName(set.name)) return null;
      return { type: "room-name", name: set.name === null ? null : set.name.trim() };
    }
    case "room-visible": {
      const set = msg as RoomVisibleMessage;
      if (typeof set.visible !== "boolean") return null;
      return { type: "room-visible", visible: set.visible };
    }
    case "room-admin": {
      const claim = msg as RoomAdminMessage;
      if (typeof claim.admin !== "string" || claim.admin.length === 0 || claim.admin.length > 128) return null;
      return { type: "room-admin", admin: claim.admin };
    }
    case "discover":
      return { type: "discover" };
    case "request-join": {
      const ask = msg as RequestJoinMessage;
      if (typeof ask.listing !== "string" || ask.listing.length === 0 || ask.listing.length > 64) return null;
      if (!validNick(ask.nick)) return null;
      if (ask.pid !== undefined && (typeof ask.pid !== "string" || ask.pid.length === 0 || ask.pid.length > 64)) {
        return null;
      }
      if (!validProofPart(ask.key) || !validProofPart(ask.signature) || !validPin(ask.pin)) return null;
      return {
        type: "request-join",
        listing: ask.listing,
        nick: ask.nick.trim(),
        ...(ask.pid !== undefined ? { pid: ask.pid } : {}),
        ...(ask.key !== undefined ? { key: ask.key } : {}),
        ...(ask.signature !== undefined ? { signature: ask.signature } : {}),
        ...(ask.pin !== undefined ? { pin: ask.pin } : {}),
      };
    }
    case "pin-change": {
      const change = msg as PinChangeMessage;
      if (typeof change.pin !== "string" || !PIN_PATTERN.test(change.pin)) return null;
      if (typeof change.newPin !== "string" || !PIN_PATTERN.test(change.newPin)) return null;
      return { type: "pin-change", pin: change.pin, newPin: change.newPin };
    }
    case "request-cancel":
      return { type: "request-cancel" };
    case "request-decide": {
      const decide = msg as RequestDecideMessage;
      if (typeof decide.id !== "string" || decide.id.length === 0 || decide.id.length > 64) return null;
      if (typeof decide.approve !== "boolean") return null;
      return { type: "request-decide", id: decide.id, approve: decide.approve };
    }
    case "leave":
      return { type: "leave" };
    case "relay": {
      const relay = msg as RelayMessage;
      if (typeof relay.to !== "string" || relay.to.length === 0) return null;
      if (relay.kind !== "sdp" && relay.kind !== "ice") return null;
      return { type: "relay", to: relay.to, kind: relay.kind, payload: relay.payload };
    }
    default:
      return null;
  }
}
