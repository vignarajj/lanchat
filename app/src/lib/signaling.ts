// LAN Chat signaling client (plan §9 1.2/1.3).
//
// Typed WSS client for the @lanchat/server protocol. Owns:
// - the versioned join handshake (PROTOCOL_VERSION),
// - a bounded reconnect window: tries a new session for at most
//   RECONNECT_WINDOW_MS (default: no end), backing off 500ms→15s; past a window the client is
//   "dead" and only a manual retry re-arms it (room-lost UX, plan §Phase1).
// - server error codes surfaced verbatim for the join screen.
//
// No framework imports — the state machine is unit-testable headless.

import {
  FATAL_JOIN_ERRORS,
  PROTOCOL_VERSION,
  ROOM_CODE_LENGTH,
  codeAlphabet,
  joinProofText,
  type ClientMessage,
  type PinChangedMessage,
  type ServerMessage,
} from "@protocol";

import { parseJoinRequest, parseResolved } from "./rooms-wire.ts";

export { PROTOCOL_VERSION };

/** `idle`: no join attempted yet, or stopped deliberately (leave, fatal join error). */
export type SignalingState = "idle" | "connecting" | "online" | "reconnecting" | "dead";

/**
 * A fresh room code from the unambiguous protocol alphabet. The code is the
 * only thing standing between a room and the rest of the LAN, so it uses the
 * CSPRNG with rejection sampling (no modulo bias), not Math.random.
 */
export function newRoomCode(
  random: (bytes: Uint8Array) => Uint8Array = (bytes) => crypto.getRandomValues(bytes),
): string {
  const alphabet = codeAlphabet();
  const limit = 256 - (256 % alphabet.length);
  let code = "";
  while (code.length < ROOM_CODE_LENGTH) {
    for (const byte of random(new Uint8Array(16))) {
      if (byte < limit) code += alphabet[byte % alphabet.length];
      if (code.length === ROOM_CODE_LENGTH) break;
    }
  }
  return code;
}

/** Port the signaling server listens on while the app runs from the Vite dev server. */
export const DEV_SIGNALING_PORT = 8443;

/**
 * Default signaling URL for the join form. The production bundle serves the
 * app and WSS from one origin, so the page's own host (including any
 * non-default PORT) is right; only the split-origin dev setup (Vite on its
 * own port) points at the separate signaling port.
 */
export function defaultSignalingUrl(
  loc: { hostname: string; host: string } | null,
  dev: boolean,
): string {
  if (!loc || !loc.hostname) return `wss://localhost:${DEV_SIGNALING_PORT}`;
  return dev ? `wss://${loc.hostname}:${DEV_SIGNALING_PORT}` : `wss://${loc.host}`;
}

/** A bounded retry window, for callers that ask for one. The app itself never gives up. */
export const RECONNECT_WINDOW_MS = 30_000;
const BACKOFF_BASE_MS = 500;
const BACKOFF_CAP_MS = 15_000;

/** Signs a server challenge with this browser's device key; undefined when there is no key to sign with. */
export type Prover = (text: string) => Promise<{ key: string; signature: string } | undefined>;

/** A rejoin PIN typed for this join: the person's own, or the one chosen for a new name. Never stored. */
export interface PinEntry {
  pin?: string;
  newPin?: string;
}

export type PinChangeResult = PinChangedMessage["result"] | "offline";

/** How long to wait for the challenge. An older server sends none, and then says why it refuses the join. */
export const CHALLENGE_WAIT_MS = 5_000;

export interface SignalingEvents {
  onState?: (state: SignalingState, detail: string) => void;
  onJoined?: (msg: Extract<ServerMessage, { type: "joined" }>) => void;
  onPeers?: (msg: Extract<ServerMessage, { type: "peers" }>) => void;
  onRelay?: (msg: Extract<ServerMessage, { type: "relay" }>) => void;
  /** Room controls state: owner peer id, lock, whether a passcode is set. */
  onRoom?: (msg: Extract<ServerMessage, { type: "room" }>) => void;
  onError?: (code: string, message: string) => void;
  /** Someone is asking to join this room (0.6). Also sent for requests still open when we joined. */
  onJoinRequest?: (request: { id: string; nick: string }) => void;
  /** A request is over: answered by a member, withdrawn, expired or closed (0.6). */
  onJoinRequestResolved?: (resolved: NonNullable<ReturnType<typeof parseResolved>>) => void;
  /** Duplicate-tab takeover: the CURRENT client was evicted; do not reconnect. */
  onTaken?: (message: string) => void;
}

export interface SignalingSocket {
  /** 0 while still connecting, as a browser WebSocket reports it. */
  readonly readyState?: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: "open", fn: () => void): void;
  addEventListener(type: "message", fn: (ev: { data: unknown }) => void): void;
  addEventListener(type: "close", fn: (ev: { code: number }) => void): void;
}

export interface SignalingSocketFactory {
  (url: string): SignalingSocket;
}

export const defaultSocketFactory: SignalingSocketFactory = (url) => new WebSocket(url) as unknown as SignalingSocket;

export class SignalingClient {
  private socket: SignalingSocket | null = null;
  private reconnecting = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private windowStart = 0;
  private attempt = 0;
  private stopped = true;
  private detail = "";
  private readonly handlers: SignalingEvents;
  private readonly windowMs: number;

  constructor(
    private readonly socketFactory: SignalingSocketFactory = defaultSocketFactory,
    events: SignalingEvents = {},
    private readonly state: (s: SignalingState, detail?: string) => void = () => {},
    opts: { reconnectWindowMs?: number } = {},
  ) {
    this.handlers = {
      onState: events.onState,
      onJoined: events.onJoined,
      onPeers: events.onPeers,
      onRelay: events.onRelay,
      onRoom: events.onRoom,
      onError: events.onError,
      onJoinRequest: events.onJoinRequest,
      onJoinRequestResolved: events.onJoinRequestResolved,
      onTaken: events.onTaken,
    };
    this.windowMs = opts.reconnectWindowMs ?? Number.POSITIVE_INFINITY;
  }

  /** Assignable event handlers; the App UI wires these directly. */
  get onState() { return this.handlers.onState; }
  set onState(fn: SignalingEvents["onState"]) { this.handlers.onState = fn; }
  get onJoined() { return this.handlers.onJoined; }
  set onJoined(fn: SignalingEvents["onJoined"]) { this.handlers.onJoined = fn; }
  get onPeers() { return this.handlers.onPeers; }
  set onPeers(fn: SignalingEvents["onPeers"]) { this.handlers.onPeers = fn; }
  get onRelay() { return this.handlers.onRelay; }
  set onRelay(fn: SignalingEvents["onRelay"]) { this.handlers.onRelay = fn; }
  get onRoom() { return this.handlers.onRoom; }
  set onRoom(fn: SignalingEvents["onRoom"]) { this.handlers.onRoom = fn; }
  get onError() { return this.handlers.onError; }
  set onError(fn: SignalingEvents["onError"]) { this.handlers.onError = fn; }
  get onJoinRequest() { return this.handlers.onJoinRequest; }
  set onJoinRequest(fn: SignalingEvents["onJoinRequest"]) { this.handlers.onJoinRequest = fn; }
  get onJoinRequestResolved() { return this.handlers.onJoinRequestResolved; }
  set onJoinRequestResolved(fn: SignalingEvents["onJoinRequestResolved"]) { this.handlers.onJoinRequestResolved = fn; }
  get onTaken() { return this.handlers.onTaken; }
  set onTaken(fn: SignalingEvents["onTaken"]) { this.handlers.onTaken = fn; }

  /** Snapshot for the join screen without subscribing to events. */
  getState(): { state: SignalingState; detail: string; room: string; nick: string } {
    return { state: this.phase, detail: this.detail, room: this.room, nick: this.nick };
  }

  get current(): SignalingState {
    return this.phase;
  }

  private phase: SignalingState = "idle";
  private clockOffsetMs = 0;

  /** Server-relative clock for room-scoped expiry (statuses). */
  serverNow(): number {
    return Date.now() + this.clockOffsetMs;
  }

  private setState(next: SignalingState, detail = ""): void {
    this.phase = next;
    this.detail = detail;
    this.handlers.onState?.(next, detail);
  }

  /**
   * `admit` is the one-time token from an approved join request (0.6). It is
   * sent with the first join only: once in, a reconnect is a member's.
   */
  connect(
    url: string,
    room: string,
    nick: string,
    profileId?: string,
    passcode?: string,
    admit?: string,
    creator = false,
    admin?: string,
    pins?: PinEntry,
  ): void {
    this.pins = pins;
    this.url = url;
    this.room = room;
    this.nick = nick;
    this.profileId = profileId;
    this.passcode = passcode;
    this.admit = admit;
    this.creator = creator;
    this.admin = admin;
    this.stopped = false;
    this.attempt = 0;
    this.setState("connecting");
    this.open();
  }

  private url = "";
  private room = "";
  private nick = "";
  private profileId: string | undefined;
  /** Sent with every join of this session; members are let back in without it anyway. */
  private passcode: string | undefined;
  /** Approval token for the first join; dropped once we are in. */
  private admit: string | undefined;
  /** This browser made the room; said on every join, reconnects included. */
  private creator = false;
  /** This tab's admin sign-in, so the room treats us as its admin. */
  private admin: string | undefined;
  /** Sent until we are in, so a connection lost on the way does not ask for the PIN again. */
  private pins: PinEntry | undefined;
  /** Set by the app once its device key is open. Without it the join is sent with no proof. */
  prove: Prover | undefined;
  private pinWaiting: ((result: PinChangeResult) => void) | null = null;

  /** Manual retry after the window expired (or after a deliberate stop). */
  retry(): void {
    if (this.stopped) return this.connect(this.url, this.room, this.nick, this.profileId, this.passcode, this.admit, this.creator, this.admin, this.pins);
    this.attempt = 0;
    this.reconnecting = false;
    this.setState("connecting", "manual retry");
    this.open();
  }

  stop(): void {
    this.stopped = true;
    // A dropped session that is abandoned is "room lost"; anything else
    // (leave, fatal join error, takeover) returns the join form to idle.
    if (this.phase === "reconnecting") this.setState("dead", "stopped");
    else if (this.phase !== "idle" && this.phase !== "dead") this.setState("idle");
    this.reconnecting = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.socket?.close();
    this.socket = null;
    this.settlePin("offline");
  }

  /** Change the rejoin PIN of the person we are in the room as. */
  changePin(pin: string, newPin: string): Promise<PinChangeResult> {
    if (this.phase !== "online") return Promise.resolve("offline");
    this.settlePin("offline");
    return new Promise((resolve) => {
      this.pinWaiting = resolve;
      this.send({ type: "pin-change", pin, newPin });
    });
  }

  private settlePin(result: PinChangeResult): void {
    this.pinWaiting?.(result);
    this.pinWaiting = null;
  }

  send(message: ClientMessage): void {
    // A socket still connecting cannot send; the frame is dropped like one for a closed socket.
    if (this.socket && this.socket.readyState !== 0) this.socket.send(JSON.stringify(message));
  }

  /** The network came back or the tab was shown: try now instead of waiting out the delay. */
  nudge(): void {
    if (this.phase !== "reconnecting" || this.stopped) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnecting = false;
    this.attempt = 0;
    this.open();
  }

  relay(to: string, kind: "sdp" | "ice", payload: unknown): void {
    this.send({ type: "relay", to, kind, payload });
  }

  /** Owner only; the server answers a non-owner with a "not-owner" error. */
  setRoomLocked(locked: boolean): void {
    this.send({ type: "room-lock", locked });
  }

  /** Owner only; null clears the passcode. */
  setRoomPasscode(passcode: string | null): void {
    this.send({ type: "room-passcode", passcode });
  }

  /** Owner only: the name shown in the nearby-rooms list; null goes back to the default. */
  setRoomName(name: string | null): void {
    this.send({ type: "room-name", name });
  }

  /** Owner only: list the room to people on this server, or stop listing it. */
  setRoomVisible(visible: boolean): void {
    this.send({ type: "room-visible", visible });
  }

  /** Any member: let a person who asked to join in, or turn them away. The first answer wins. */
  decideRequest(id: string, approve: boolean): void {
    this.send({ type: "request-decide", id, approve });
  }

  /** Signed in as admin while already in the room. */
  claimAdmin(token: string): void {
    this.admin = token;
    if (this.phase === "online") this.send({ type: "room-admin", admin: token });
  }

  /** Owner only: end the room for everyone. */
  deleteRoom(): void {
    this.send({ type: "room-delete" });
  }

  /** Owner only: drop `peer` from the room and bar that profile from rejoining. */
  removeFromRoom(peer: string): void {
    this.send({ type: "room-remove", peer });
  }

  private open(): void {
    // Only one connection at a time. A second one (a retry and a wake-up together, common on phones)
    // makes the server tell the first that another tab joined; nothing from a replaced one counts.
    const previous = this.socket;
    const socket = this.socketFactory(this.url);
    this.socket = socket;
    previous?.close();
    let joined = false;
    let waiting: ReturnType<typeof setTimeout> | undefined;
    const join = (proof?: { key: string; signature: string }) => {
      if (socket !== this.socket || joined) return;
      joined = true;
      clearTimeout(waiting);
      socket.send(
        JSON.stringify({
          type: "join",
          room: this.room,
          nick: this.nick,
          pv: PROTOCOL_VERSION,
          ...(this.profileId !== undefined ? { pid: this.profileId } : {}),
          ...(this.passcode !== undefined ? { passcode: this.passcode } : {}),
          ...(this.admit !== undefined ? { admit: this.admit } : {}),
          ...(this.creator ? { creator: true } : {}),
          ...(this.admin ? { admin: this.admin } : {}),
          ...(proof ?? {}),
          ...(this.pins ?? {}),
        }),
      );
    };
    socket.addEventListener("open", () => {
      if (socket !== this.socket) return;
      if (this.prove && this.profileId !== undefined) waiting = setTimeout(join, CHALLENGE_WAIT_MS);
      else join();
    });
    socket.addEventListener("message", (ev) => {
      if (socket !== this.socket) return;
      let msg: ServerMessage | null = null;
      try {
        msg = JSON.parse(String(ev.data)) as ServerMessage;
      } catch {
        return;
      }
      switch (msg.type) {
        case "challenge": {
          if (!this.prove || this.profileId === undefined) break;
          clearTimeout(waiting);
          const text = joinProofText("join", msg.challenge, this.room, this.profileId);
          // A key that cannot sign still sends the join, so the server can say what is wrong.
          void this.prove(text).then(join, () => join());
          break;
        }
        case "pin-changed":
          this.settlePin(msg.result);
          break;
        case "joined":
          this.attempt = 0;
          this.reconnecting = false;
          if (typeof msg.serverTime === "number" && Number.isFinite(msg.serverTime)) {
            this.clockOffsetMs = msg.serverTime - Date.now();
          }
          this.admit = undefined;
          this.pins = undefined;
          this.setState("online");
          this.handlers.onJoined?.(msg);
          break;
        case "peers":
          this.handlers.onPeers?.(msg);
          break;
        case "relay":
          this.handlers.onRelay?.(msg);
          break;
        case "room":
          this.handlers.onRoom?.(msg);
          break;
        case "join-request": {
          const request = parseJoinRequest(msg);
          if (request) this.handlers.onJoinRequest?.(request);
          break;
        }
        case "join-request-resolved": {
          const resolved = parseResolved(msg);
          if (resolved) this.handlers.onJoinRequestResolved?.(resolved);
          break;
        }
        case "session-taken":
          this.handlers.onTaken?.(msg.message);
          // Losing the seat is terminal for this tab: "dead", not "idle".
          this.setState("dead", msg.message);
          this.stop();
          break;
        case "error":
          // fatal join problems stop the machine; transient ones just surface
          if ((FATAL_JOIN_ERRORS as readonly string[]).includes(msg.code)) {
            // A wrong PIN is not sent again by a retry.
            this.pins = undefined;
            this.handlers.onError?.(msg.code, msg.message);
            this.stop();
          } else {
            this.handlers.onError?.(msg.code, msg.message);
          }
          break;
      }
    });
    socket.addEventListener("close", (ev) => {
      clearTimeout(waiting);
      if (this.stopped || socket !== this.socket) return;
      this.settlePin("offline");
      // The server closes with a policy code on takeover/version faults; the
      // message handler already surfaced them. Reconnect only on transport loss.
      this.scheduleReconnect(`closed (${ev.code})`);
    });
  }

  private scheduleReconnect(detail: string): void {
    if (this.reconnecting) return;
    this.reconnecting = true;
    if (this.attempt === 0) this.windowStart = Date.now();
    const elapsed = Date.now() - this.windowStart;
    if (elapsed >= this.windowMs) {
      this.setState("dead", detail);
      this.reconnecting = false;
      return;
    }
    const delay = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** this.attempt);
    this.attempt += 1;
    this.setState("reconnecting", detail);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.stopped) {
        this.reconnecting = false;
        return;
      }
      this.reconnecting = false;
      this.open();
    }, delay);
  }
}
