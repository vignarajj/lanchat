// Wire protocol for the LAN signaling channel.
//
// The server routes connection setup traffic only (descriptions, ICE
// candidates, roster). Chat, file and status payloads never pass through it —
// they travel over WebRTC DataChannels established between browsers.

/** An application-level peer identity handed out by the server. */
export interface PeerInfo {
  id: string;
  nick: string;
}

export interface JoinMessage {
  type: "join";
  room: string;
  nick: string;
  /** Wire protocol version the client speaks (plan §9 1.2). */
  pv: number;
  /**
   * Optional persistent browser-profile id (plan §8 identity). Lets a second
   * tab in the same browser profile take over even when the nickname changed.
   * Older clients omit it; the server falls back to nick-based takeover.
   */
  pid?: string;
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

export type ClientMessage = JoinMessage | LeaveMessage | RelayMessage;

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

export type ServerMessage =
  | JoinedMessage
  | PeersMessage
  | RelayForward
  | ErrorMessage
  | SessionTakenMessage;

/** Bump when a change breaks the wire contract; clients gate on this. */
export const PROTOCOL_VERSION = 1;

export const ROOM_CODE_LENGTH = 6;
/** A-Z and 2-9: unambiguous when read aloud or scribbled on paper. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
/** nicks <= 32 chars per plan §Bounds. */
export const NICK_MAX = 32;
export const ROOM_MAX_PEERS = 5;
/** Guard against runaway room creation; one pilot room needs 1-5. */
export const MAX_ROOMS = 200;

/**
 * Per-connection data-frame throttle (plan §9 1.2 "origin/payload checks +
 * throttling"). Sliding 10 s window; over-limit frames are dropped with one
 * `throttled` error per violating window. A violating window starts at the
 * first dropped frame and lasts FRAME_WINDOW_MS, so one burst counts once.
 */
export const FRAME_WINDOW_MS = 10_000;
export const FRAME_LIMIT = 120;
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
      return {
        type: "join",
        room: join.room,
        nick: join.nick.trim(),
        pv: join.pv,
        ...(join.pid !== undefined ? { pid: join.pid } : {}),
      };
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
