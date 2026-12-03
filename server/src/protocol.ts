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

export type ServerMessage =
  | JoinedMessage
  | PeersMessage
  | RelayForward
  | ErrorMessage;

export const ROOM_CODE_LENGTH = 6;
/** A-Z and 2-9: unambiguous when read aloud or scribbled on paper. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
/** nicks <= 32 chars per plan §Bounds. */
export const NICK_MAX = 32;
export const ROOM_MAX_PEERS = 5;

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
      return { type: "join", room: join.room, nick: join.nick.trim() };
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
