// Client for the nearby-rooms list and join requests (0.6).
//
// A person who has not joined a room opens this separate socket: it asks the
// server for the list, keeps it current, and can ask one listed room to let
// them in. It never joins; on approval the app closes it and joins normally
// with the room code and token it was given. Framework-free, with an injected
// socket factory, so it runs headless in tests like SignalingClient.

import { joinProofText, type ClientMessage, type RoomListing } from "@protocol";
import { defaultSocketFactory, type Prover, type SignalingSocket, type SignalingSocketFactory } from "./signaling.ts";
import {
  parseRequestApproved,
  parseRequestDenied,
  parseRequestSent,
  parseRooms,
} from "./rooms-wire.ts";

/**
 * `unavailable`: the server cannot list rooms (the operator turned it off, or
 * it is an older server), so the panel should be hidden rather than show an error.
 */
export type DiscoveryState = "idle" | "connecting" | "open" | "closed" | "unavailable";

export interface DiscoveryEvents {
  onState?: (state: DiscoveryState) => void;
  /** The current list, whole, on connect and after every change. */
  onRooms?: (rooms: RoomListing[]) => void;
  /** The request reached the room's members; it stays open `ttlMs`. */
  onSent?: (info: { id: string; ttlMs: number }) => void;
  /** Approved: close this client and join `room` with `token`. */
  onApproved?: (info: { id: string; room: string; token: string }) => void;
  /** Ended without a way in: denied, ran out of time, or the room closed. */
  onDenied?: (info: { id: string; reason: "denied" | "expired" | "closed" }) => void;
  /** A refused ask or other server error, by code (request-cooldown, room-full, …). */
  onError?: (code: string, message: string) => void;
}

export class DiscoveryClient {
  private socket: SignalingSocket | null = null;
  private phase: DiscoveryState = "idle";
  private gotList = false;
  /** This connection's challenge, signed when asking to join. */
  private challenge = "";
  /** Counts asks and cancels, so a request cancelled while it was being signed is not sent. */
  private asks = 0;

  constructor(
    private readonly events: DiscoveryEvents = {},
    private readonly socketFactory: SignalingSocketFactory = defaultSocketFactory,
    private readonly prove?: Prover,
  ) {}

  get state(): DiscoveryState {
    return this.phase;
  }

  private setState(next: DiscoveryState): void {
    if (this.phase === next) return;
    this.phase = next;
    this.events.onState?.(next);
  }

  private send(message: ClientMessage): void {
    if (this.socket && this.phase === "open") this.socket.send(JSON.stringify(message));
  }

  /** Connect and ask for the list. Safe to call again after `closed` to retry. */
  open(url: string): void {
    this.close();
    this.gotList = false;
    this.challenge = "";
    this.setState("connecting");
    let socket: SignalingSocket;
    try {
      socket = this.socketFactory(url);
    } catch {
      // A malformed address: nothing to connect to.
      this.setState("closed");
      return;
    }
    this.socket = socket;
    socket.addEventListener("open", () => {
      if (this.socket !== socket) return;
      this.setState("open");
      this.send({ type: "discover" });
    });
    socket.addEventListener("message", (ev) => {
      if (this.socket === socket) this.handle(String(ev.data));
    });
    socket.addEventListener("close", () => {
      if (this.socket !== socket) return;
      this.socket = null;
      // A server that refused to list rooms is not "closed": the panel stays hidden.
      if (this.phase !== "unavailable") this.setState("closed");
    });
  }

  /**
   * Ask the members of the listed room `listing` to let this person in. `pin` is
   * needed under a name that has one, from a browser the server does not know.
   */
  async requestJoin(listing: string, nick: string, pid?: string, pin?: string): Promise<void> {
    const ask = ++this.asks;
    const socket = this.socket;
    let proof: { key: string; signature: string } | undefined;
    if (this.prove && this.challenge && pid !== undefined) {
      proof = await this.prove(joinProofText("ask", this.challenge, listing, pid)).catch(() => undefined);
      if (ask !== this.asks || socket !== this.socket) return;
    }
    this.send({ type: "request-join", listing, nick, ...(pid !== undefined ? { pid } : {}), ...(proof ?? {}), ...(pin ? { pin } : {}) });
  }

  /** Withdraw the open request. */
  cancel(): void {
    this.asks++;
    this.send({ type: "request-cancel" });
  }

  close(): void {
    const socket = this.socket;
    this.socket = null;
    socket?.close();
    if (this.phase !== "idle" && this.phase !== "unavailable") this.setState("closed");
  }

  private handle(text: string): void {
    let frame: { type?: unknown; code?: unknown; message?: unknown };
    try {
      frame = JSON.parse(text) as typeof frame;
    } catch {
      return;
    }
    if (frame === null || typeof frame !== "object") return;
    switch (frame.type) {
      case "challenge": {
        const { challenge } = frame as { challenge?: unknown };
        if (typeof challenge === "string") this.challenge = challenge;
        break;
      }
      case "rooms": {
        const rooms = parseRooms(frame);
        if (rooms) {
          this.gotList = true;
          this.events.onRooms?.(rooms);
        }
        break;
      }
      case "request-sent": {
        const info = parseRequestSent(frame);
        if (info) this.events.onSent?.(info);
        break;
      }
      case "request-approved": {
        const info = parseRequestApproved(frame);
        if (info) this.events.onApproved?.(info);
        break;
      }
      case "request-denied": {
        const info = parseRequestDenied(frame);
        if (info) this.events.onDenied?.(info);
        break;
      }
      case "error": {
        const code = typeof frame.code === "string" ? frame.code : "error";
        const message = typeof frame.message === "string" ? frame.message : "";
        // Before the first list, "bad-frame" means an older server that does not
        // know `discover`; "discovery-off" means the operator turned it off.
        if (!this.gotList && (code === "discovery-off" || code === "bad-frame")) {
          this.setState("unavailable");
          return;
        }
        this.events.onError?.(code, message);
        break;
      }
    }
  }
}
