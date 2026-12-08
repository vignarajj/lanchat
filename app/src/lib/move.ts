// Device-to-device history move (0.5 phase 8).
//
// The old device shows a QR code for `/?room=CODE#move=SECRET`. The secret
// sits in the URL fragment, which browsers never send to the server. The
// new device joins that room and, on every DataChannel that opens, asks
// for the history with the secret. Only the device that made the QR code
// answers, once, within ten minutes. It sends the history JSON in ordered
// chunks with its SHA-256, and the new device replies when it has merged
// it. Other people in the room ignore these frames.

import { randomId } from "./profile.ts";
import { HISTORY_MAX_CHARS } from "./history.ts";
import { sha256Hex } from "./wire.ts";

export const MOVE_CHUNK_CHARS = 16_000;
export const MOVE_OFFER_TTL_MS = 10 * 60_000;
/** Chunks sent between waits for the channel buffer to drain. */
const DRAIN_EVERY = 16;
const SECRET_PATTERN = /^[A-Za-z0-9-]{16,64}$/;
/** URL fragment key that carries the secret. */
export const MOVE_PARAM = "move";

export type MoveFrame =
  | { v: 1; kind: "move-request"; secret: string }
  | { v: 1; kind: "move-start"; id: string; chars: number; chunks: number; sha256: string }
  | { v: 1; kind: "move-chunk"; id: string; index: number; data: string }
  | { v: 1; kind: "move-done"; id: string; ok: boolean; error: string };

/** Cheap test so other managers never see move frames. */
export function isMoveFrame(data: string): boolean {
  return data.includes('"kind":"move-');
}

export function parseMoveFrame(data: string): MoveFrame | null {
  let o: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(data);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    o = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  if (o.v !== 1) return null;
  const transferId = typeof o.id === "string" && o.id.length > 0 && o.id.length <= 64;
  switch (o.kind) {
    case "move-request":
      return typeof o.secret === "string" && SECRET_PATTERN.test(o.secret) ? { v: 1, kind: "move-request", secret: o.secret } : null;
    case "move-start": {
      const { chars, chunks, sha256 } = o;
      if (!transferId || typeof chars !== "number" || !Number.isSafeInteger(chars) || chars <= 0 || chars > HISTORY_MAX_CHARS) return null;
      if (chunks !== Math.ceil(chars / MOVE_CHUNK_CHARS) || typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) return null;
      return { v: 1, kind: "move-start", id: o.id as string, chars, chunks, sha256 };
    }
    case "move-chunk": {
      const { index, data: part } = o;
      if (!transferId || typeof index !== "number" || !Number.isSafeInteger(index) || index < 0) return null;
      if (typeof part !== "string" || part.length === 0 || part.length > MOVE_CHUNK_CHARS) return null;
      return { v: 1, kind: "move-chunk", id: o.id as string, index, data: part };
    }
    case "move-done":
      if (!transferId || typeof o.ok !== "boolean" || typeof o.error !== "string" || o.error.length > 300) return null;
      return { v: 1, kind: "move-done", id: o.id as string, ok: o.ok, error: o.error };
    default:
      return null;
  }
}

/** Secret from a URL fragment such as `#move=SECRET`, or null. */
export function moveSecretFromHash(hash: string): string | null {
  const value = new URLSearchParams(hash.replace(/^#/, "")).get(MOVE_PARAM);
  return value && SECRET_PATTERN.test(value) ? value : null;
}

/** The pairing link: the room invite plus the secret in the fragment. */
export function moveUrl(inviteLink: string, secret: string): string {
  const url = new URL(inviteLink);
  url.hash = `${MOVE_PARAM}=${secret}`;
  return url.toString();
}

export interface MoveTransport {
  send(peerId: string, data: string): boolean;
  waitForDrain(peerId: string): Promise<void>;
}

export type SendPhase = "waiting" | "sending" | "sent" | "done" | "failed" | "expired" | "cancelled";

export interface MoveSendState {
  phase: SendPhase;
  /** 0–1 while sending. */
  progress: number;
  error: string;
}

/** Old device: answers one move request carrying its secret. */
export class MoveSender {
  readonly secret = randomId().replace(/-/g, "");
  readonly id = randomId().replace(/-/g, "").slice(0, 32);
  state: MoveSendState = { phase: "waiting", progress: 0, error: "" };
  private peer: string | null = null;
  private readonly expiresAt: number;

  constructor(
    private readonly options: {
      transport: MoveTransport;
      /** The history JSON to send, built when a request arrives. */
      bundle: () => Promise<string>;
      now?: () => number;
      onChange?: (state: MoveSendState) => void;
    },
  ) {
    this.expiresAt = this.now() + MOVE_OFFER_TTL_MS;
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  /** Read fresh: cancel() and peer loss change it while sending. */
  private get phase(): SendPhase {
    return this.state.phase;
  }

  private set(patch: Partial<MoveSendState>): void {
    this.state = { ...this.state, ...patch };
    this.options.onChange?.(this.state);
  }

  cancel(): void {
    if (this.state.phase === "waiting" || this.state.phase === "sending" || this.state.phase === "sent") {
      this.set({ phase: "cancelled" });
    }
  }

  receive(peerId: string, frame: MoveFrame): void {
    if (frame.kind === "move-request") void this.handleRequest(peerId, frame.secret);
    else if (frame.kind === "move-done" && frame.id === this.id && peerId === this.peer && this.state.phase === "sent") {
      this.set(frame.ok ? { phase: "done", progress: 1 } : { phase: "failed", error: frame.error || "the other device could not import it" });
    }
  }

  /** The peer the history went to left before confirming. */
  handlePeerClose(peerId: string): void {
    if (peerId === this.peer && (this.state.phase === "sending" || this.state.phase === "sent")) {
      this.set({ phase: "failed", error: "the other device left before the move finished" });
    }
  }

  private async handleRequest(peerId: string, secret: string): Promise<void> {
    if (this.state.phase !== "waiting" || secret !== this.secret) return;
    if (this.now() > this.expiresAt) {
      this.set({ phase: "expired" });
      return;
    }
    this.peer = peerId;
    this.set({ phase: "sending", progress: 0 });
    let text: string;
    try {
      text = await this.options.bundle();
    } catch (error) {
      this.set({ phase: "failed", error: `could not read local history: ${String(error)}` });
      return;
    }
    if (text.length > HISTORY_MAX_CHARS) {
      this.set({ phase: "failed", error: "history is larger than 64 MiB" });
      return;
    }
    const chunks = Math.ceil(text.length / MOVE_CHUNK_CHARS);
    const sha256 = await sha256Hex(new TextEncoder().encode(text).buffer as ArrayBuffer);
    const send = (frame: MoveFrame): boolean => this.options.transport.send(peerId, JSON.stringify(frame));
    if (!send({ v: 1, kind: "move-start", id: this.id, chars: text.length, chunks, sha256 })) {
      this.set({ phase: "failed", error: "the other device disconnected" });
      return;
    }
    for (let index = 0; index < chunks; index++) {
      if (this.phase !== "sending") return; // cancelled or peer gone
      const data = text.slice(index * MOVE_CHUNK_CHARS, (index + 1) * MOVE_CHUNK_CHARS);
      if (!send({ v: 1, kind: "move-chunk", id: this.id, index, data })) {
        this.set({ phase: "failed", error: "the other device disconnected" });
        return;
      }
      if ((index + 1) % DRAIN_EVERY === 0) {
        await this.options.transport.waitForDrain(peerId);
        this.set({ progress: (index + 1) / chunks });
      }
    }
    if (this.phase === "sending") this.set({ phase: "sent", progress: 1 });
  }
}

export type ReceivePhase = "looking" | "receiving" | "importing" | "done" | "failed";

export interface MoveReceiveState {
  phase: ReceivePhase;
  progress: number;
  error: string;
  /** What the import added, once done. */
  summary: string;
}

/** New device: asks every connected peer, takes the history from the first that answers. */
export class MoveReceiver {
  state: MoveReceiveState = { phase: "looking", progress: 0, error: "", summary: "" };
  private asked = new Set<string>();
  private source: { peerId: string; id: string; chars: number; chunks: number; sha256: string; parts: string[] } | null =
    null;

  constructor(
    private readonly options: {
      transport: MoveTransport;
      secret: string;
      /** Merge the received JSON; resolves to a summary, throws a message for the person. */
      apply: (text: string) => Promise<string>;
      onChange?: (state: MoveReceiveState) => void;
    },
  ) {}

  private set(patch: Partial<MoveReceiveState>): void {
    this.state = { ...this.state, ...patch };
    this.options.onChange?.(this.state);
  }

  /** A DataChannel opened: ask this peer (once) for the history. */
  handlePeerOpen(peerId: string): void {
    if (this.state.phase !== "looking" || this.asked.has(peerId)) return;
    this.asked.add(peerId);
    this.options.transport.send(peerId, JSON.stringify({ v: 1, kind: "move-request", secret: this.options.secret }));
  }

  handlePeerClose(peerId: string): void {
    this.asked.delete(peerId);
    if (this.source?.peerId === peerId && this.state.phase === "receiving") {
      this.source = null;
      this.set({ phase: "failed", error: "Your other device left before the move finished. Scan its QR code again." });
    }
  }

  receive(peerId: string, frame: MoveFrame): void {
    if (frame.kind === "move-start") {
      if (this.state.phase !== "looking" || !this.asked.has(peerId)) return;
      this.source = { peerId, id: frame.id, chars: frame.chars, chunks: frame.chunks, sha256: frame.sha256, parts: [] };
      this.set({ phase: "receiving", progress: 0 });
      return;
    }
    if (frame.kind !== "move-chunk") return;
    const source = this.source;
    if (!source || source.peerId !== peerId || frame.id !== source.id || this.state.phase !== "receiving") return;
    if (frame.index !== source.parts.length) {
      this.fail(peerId, source.id, "history arrived out of order");
      return;
    }
    source.parts.push(frame.data);
    if (source.parts.length % 16 === 0) this.set({ progress: source.parts.length / source.chunks });
    if (source.parts.length === source.chunks) void this.finish(source);
  }

  private fail(peerId: string, id: string, error: string): void {
    this.source = null;
    this.set({ phase: "failed", error: `The move failed: ${error}.` });
    this.options.transport.send(peerId, JSON.stringify({ v: 1, kind: "move-done", id, ok: false, error }));
  }

  private async finish(source: NonNullable<MoveReceiver["source"]>): Promise<void> {
    const text = source.parts.join("");
    if (text.length !== source.chars) return this.fail(source.peerId, source.id, "history size did not match");
    const actual = await sha256Hex(new TextEncoder().encode(text).buffer as ArrayBuffer);
    if (actual !== source.sha256) return this.fail(source.peerId, source.id, "history was damaged on the way");
    this.set({ phase: "importing", progress: 1 });
    let summary: string;
    try {
      summary = await this.options.apply(text);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.source = null;
      this.set({ phase: "failed", error: message });
      this.options.transport.send(source.peerId, JSON.stringify({ v: 1, kind: "move-done", id: source.id, ok: false, error: message.slice(0, 300) }));
      return;
    }
    this.source = null;
    this.set({ phase: "done", summary });
    this.options.transport.send(source.peerId, JSON.stringify({ v: 1, kind: "move-done", id: source.id, ok: true, error: "" }));
  }
}
