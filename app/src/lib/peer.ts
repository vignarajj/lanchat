// Pair connection lifecycle per plan §9 1.3:
// - perfect negotiation: the peer whose id sorts higher is impolite — it
//   ignores colliding offers instead of rolling back;
// - candidate buffering: ICE candidates that arrive before the remote
//   description queue and apply afterwards;
// - incoming SDP payloads carry a createdAt stamp; offers older than
//   OFFER_TTL_MS are dropped;
// - DataChannel state is exposed per peer for the join screen.

import { linkPath } from "./diagnostics.ts";
import type { SignalingClient } from "./signaling.ts";
import { randomId } from "./profile.ts";

export const OFFER_TTL_MS = 60_000;
/** Backoff for recreating a pair whose ICE/DTLS connection failed. */
export const PAIR_RESTART_BASE_MS = 1_000;
export const PAIR_RESTART_CAP_MS = 15_000;
/** A link that has not opened in this long is rebuilt, even if the browser never calls it failed. */
export const LINK_OPEN_TIMEOUT_MS = 30_000;
/** Each rebuild of the same link waits longer for it, up to this. */
export const LINK_OPEN_TIMEOUT_CAP_MS = 120_000;
/** How long a working link waits for its owner once the server has lost sight of them. */
export const DEPARTED_GRACE_MS = 45_000;
/** How long a chosen file waits for the links to be made again. */
export const SEND_WAIT_MS = 10_000;

export function pairRestartDelay(attempt: number): number {
  return Math.min(PAIR_RESTART_CAP_MS, PAIR_RESTART_BASE_MS * 2 ** Math.max(0, attempt));
}

/**
 * What to do with one SDP/ICE relay frame from a room peer.
 * Every relay payload carries the sender's pair `instance` id, so a peer that
 * tore down a failed connection and started a fresh one is recognisable:
 * - deliver: frame belongs to the current pair;
 * - replace: a new remote pair is offering — drop ours and answer with a new one;
 * - drop:    stale frame from a superseded pair, or nothing to apply it to.
 * Payloads without an instance (older clients) are always delivered.
 */
export type RelayAction = "deliver" | "replace" | "drop";

export function classifyRelay(
  pair: { disposed: boolean; remoteInstance: string | undefined } | undefined,
  kind: "sdp" | "ice",
  payload: unknown,
  inRoster: boolean,
): RelayAction {
  if (!inRoster) return "drop";
  const p = payload as { desc?: { type?: unknown }; instance?: unknown } | null;
  const isOffer = kind === "sdp" && p?.desc?.type === "offer";
  if (!pair || pair.disposed) return isOffer ? "replace" : "drop";
  const instance = typeof p?.instance === "string" ? p.instance : undefined;
  if (instance && pair.remoteInstance && instance !== pair.remoteInstance) {
    return isOffer ? "replace" : "drop";
  }
  return "deliver";
}

/**
 * "unstable": the link is open but the browser has stopped hearing the other side (its network went away, or
 * its device is asleep). It often comes back by itself, or turns into "failed" within about half a minute.
 * Only what is shown changes: sending still tries the open channel.
 */
export type ChannelState = "connecting" | "open" | "closed" | "failed" | "unstable";

interface DescriptionPayload {
  desc: { type: "offer" | "answer" | "pranswer" | "rollback"; sdp: string };
  createdAt: number;
  /** Sender's pair instance id (see classifyRelay). */
  instance: string;
}

export interface PeerEvents {
  onChannelState?: (peerId: string, state: ChannelState) => void;
  /** DataChannel is open and ready for payload frames. */
  onOpen?: (peerId: string, channel: RTCDataChannel) => void;
  /** Untrusted payload frame (text or binary) from this peer. */
  onData?: (peerId: string, data: string | ArrayBuffer) => void;
  onLog?: (line: string) => void;
}

export function politeSide(selfId: string, otherId: string): boolean {
  // ids look like p12 — lexicographic compare is stable and idempotent.
  return selfId < otherId;
}

export class PeerPair {
  private pc: RTCPeerConnection;
  private dc: RTCDataChannel | null = null;
  private makingOffer = false;
  private ignoreOffer = false;
  private settingAnswer = false;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private isDisposed = false;
  /** Identifies this connection attempt in every relay payload we send. */
  readonly instance = randomId();
  private remote: string | undefined;
  private bindingWaiters: (() => void)[] = [];

  constructor(
    private readonly signaling: Pick<SignalingClient, "relay">,
    readonly peerId: string,
    readonly selfId: string,
    private readonly events: PeerEvents = {},
    pcFactory: (config: RTCConfiguration) => RTCPeerConnection = (config) => new RTCPeerConnection(config),
  ) {
    // Host-only ICE for the pilot — plan §Phase0 evidence showed it holds.
    this.pc = pcFactory({ iceServers: [], iceCandidatePoolSize: 0 });

    this.pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.signaling.relay(this.peerId, "ice", { candidate: ev.candidate.toJSON(), instance: this.instance });
      }
    };
    this.pc.onnegotiationneeded = () => {
      this.negotiate();
    };
    this.pc.onconnectionstatechange = () => {
      const st = this.pc.connectionState;
      if (st === "failed") {
        this.unstable = false;
        this.events.onChannelState?.(this.peerId, "failed");
        this.dispose();
      } else if (st === "closed") {
        this.events.onChannelState?.(this.peerId, "closed");
      } else if (st === "disconnected" && this.dc?.readyState === "open") {
        // The browser stopped hearing the other side. The channel still reads "open" until it gives up.
        this.unstable = true;
        this.events.onChannelState?.(this.peerId, "unstable");
      } else if (st === "connected" && this.unstable && this.dc?.readyState === "open") {
        this.unstable = false;
        this.events.onChannelState?.(this.peerId, "open");
      }
    };
    this.pc.ondatachannel = (ev) => this.attachChannel(ev.channel);
  }

  /** Host side offered a channel; answerer side discovers it via ondatachannel. */
  offer(): void {
    this.attachChannel(this.pc.createDataChannel("lanchat", { ordered: true }));
  }

  private attachChannel(dc: RTCDataChannel): void {
    this.dc = dc;
    dc.binaryType = "arraybuffer";
    dc.onopen = () => {
      this.events.onChannelState?.(this.peerId, "open");
      this.events.onOpen?.(this.peerId, dc);
    };
    // The other side closed the link (they left, or closed the tab).
    dc.onclose = () => {
      this.events.onChannelState?.(this.peerId, "closed");
    };
    dc.onmessage = (ev: MessageEvent) => {
      this.events.onData?.(this.peerId, ev.data as string | ArrayBuffer);
    };
  }

  private unstable = false;

  get channelState(): ChannelState {
    if (this.dc) {
      if (this.dc.readyState === "open") return "open";
      if (this.dc.readyState === "closed") return "closed";
      if (this.pc.connectionState === "failed") return "failed";
      return "connecting";
    }
    return this.pc.connectionState === "failed" ? "failed" : "connecting";
  }

  /** The path this link uses (no addresses), for the problem report. */
  async path(): Promise<ReturnType<typeof linkPath>> {
    try {
      return linkPath(((await this.pc.getStats()) as unknown as Map<string, unknown>).values());
    } catch {
      return {};
    }
  }

  get disposed(): boolean {
    return this.isDisposed;
  }

  /** The remote pair instance this pair is bound to, once one was seen. */
  get remoteInstance(): string | undefined {
    return this.remote;
  }

  private bindRemote(payload: unknown): void {
    const instance = (payload as { instance?: unknown } | null)?.instance;
    if (this.remote === undefined && typeof instance === "string" && instance.length > 0) {
      this.remote = instance;
      this.checkBinding();
    }
  }

  private async negotiate(): Promise<void> {
    if (this.isDisposed) return;
    try {
      this.makingOffer = true;
      await this.pc.setLocalDescription();
      this.checkBinding();
      if (this.pc.localDescription) {
        this.signaling.relay(this.peerId, "sdp", {
          desc: { type: this.pc.localDescription.type, sdp: this.pc.localDescription.sdp },
          createdAt: Date.now(),
          instance: this.instance,
        } satisfies DescriptionPayload);
      }
    } catch (err) {
      this.events.onLog?.(`negotiation failed: ${String(err)}`);
    } finally {
      this.makingOffer = false;
    }
  }

  async handleDescription(payload: unknown): Promise<void> {
    if (this.isDisposed) return;
    const p = payload as { desc?: { type: "offer" | "answer"; sdp: string }; createdAt?: number };
    if (!p?.desc || typeof p.createdAt !== "number") return;
    // Stale offers expire silently (plan §Bounds: offers expire 60s).
    if (p.desc.type === "offer" && Date.now() - p.createdAt > OFFER_TTL_MS) {
      this.events.onLog?.(`offer from ${this.peerId} expired (${Math.round((Date.now() - p.createdAt) / 1000)}s)`);
      return;
    }
    const polite = politeSide(this.selfId, this.peerId);
    // Canonical glare rule: an impolite peer ignores an offer whenever a local
    // offer is in flight, the state is not stable, or an answer is being set.
    const offerCollision =
      p.desc.type === "offer" && (this.makingOffer || this.pc.signalingState !== "stable" || this.settingAnswer);
    this.ignoreOffer = !polite && offerCollision;
    if (this.ignoreOffer) {
      this.events.onLog?.(`ignored glare from ${this.peerId} (impolite)`);
      return;
    }
    this.bindRemote(payload);
    try {
      this.settingAnswer = p.desc.type === "answer";
      await this.pc.setRemoteDescription(new RTCSessionDescription(p.desc));
      this.checkBinding();
      await this.flushCandidates();
      if (p.desc.type === "offer") {
        await this.pc.setLocalDescription();
        this.checkBinding();
        if (this.pc.localDescription) {
          this.signaling.relay(this.peerId, "sdp", {
            desc: { type: this.pc.localDescription.type, sdp: this.pc.localDescription.sdp },
            createdAt: Date.now(),
            instance: this.instance,
          } satisfies DescriptionPayload);
        }
      }
    } catch (err) {
      this.events.onLog?.(`remote description failed: ${String(err)}`);
      return;
    } finally {
      this.settingAnswer = false;
    }
  }

  private async flushCandidates(): Promise<void> {
    const queue = this.pendingCandidates;
    this.pendingCandidates = [];
    for (const c of queue) {
      await this.applyCandidate(c);
    }
  }

  async handleCandidate(payload: unknown): Promise<void> {
    if (this.isDisposed) return;
    const p = payload as { candidate?: RTCIceCandidateInit };
    const init = p?.candidate;
    if (!init) return;
    this.bindRemote(payload);
    if (this.pc.remoteDescription && !this.settingAnswer) {
      await this.applyCandidate(init);
    } else {
      this.pendingCandidates.push(init);
    }
  }

  private async applyCandidate(init: RTCIceCandidateInit): Promise<void> {
    try {
      await this.pc.addIceCandidate(init);
    } catch (err) {
      if (!this.ignoreOffer) {
        this.events.onLog?.(`candidate rejected by ${this.peerId}: ${String(err)}`);
      }
    }
  }

  /** Bind proof of possession to this specific DTLS association and both connection attempts. */
  identityBinding(outgoing: boolean): string {
    const binding = this.readBinding(outgoing);
    if (!binding) throw new Error("Missing WebRTC identity binding");
    return binding;
  }

  /**
   * Resolves once identityBinding can be built. The channel can report open while the browser is
   * still applying the description the binding is read from. Also resolves if the pair is disposed.
   */
  whenBindable(): Promise<void> {
    if (this.isDisposed || this.readBinding(true)) return Promise.resolve();
    return new Promise((resolve) => this.bindingWaiters.push(resolve));
  }

  private checkBinding(): void {
    if (!this.bindingWaiters.length || (!this.isDisposed && !this.readBinding(true))) return;
    for (const resolve of this.bindingWaiters.splice(0)) resolve();
  }

  private readBinding(outgoing: boolean): string | null {
    const fingerprint = (sdp?: string) => /^a=fingerprint:sha-256 ([a-f0-9:]+)\r?$/im.exec(sdp ?? "")?.[1]?.toUpperCase();
    const local = fingerprint(this.pc.localDescription?.sdp);
    const remote = fingerprint(this.pc.remoteDescription?.sdp);
    if (!local || !remote || !this.remote) return null;
    const ends = [[this.instance, local], [this.remote, remote]];
    return JSON.stringify(outgoing ? ends : ends.reverse());
  }

  get dataChannel(): RTCDataChannel | null {
    return this.dc;
  }

  /** Negotiated SCTP message cap; 0 when the browser does not expose it. */
  get maxMessageSize(): number {
    const sctp = (this.pc as RTCPeerConnection & { sctp?: RTCSctpTransport | null }).sctp;
    const max = sctp?.maxMessageSize;
    return typeof max === "number" && Number.isFinite(max) && max > 0 ? max : 0;
  }

  dispose(): void {
    this.isDisposed = true;
    this.checkBinding();
    this.dc?.close();
    this.pc.close();
  }
}
