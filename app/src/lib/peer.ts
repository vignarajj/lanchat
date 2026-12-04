// Pair connection lifecycle per plan §9 1.3:
// - perfect negotiation: the peer whose id sorts higher is impolite — it
//   ignores colliding offers instead of rolling back;
// - candidate buffering: ICE candidates that arrive before the remote
//   description queue and apply afterwards;
// - incoming SDP payloads carry a createdAt stamp; offers older than
//   OFFER_TTL_MS are dropped;
// - DataChannel state is exposed per peer for the join screen.

import type { SignalingClient } from "./signaling.ts";

export const OFFER_TTL_MS = 60_000;

export type ChannelState = "connecting" | "open" | "closed" | "failed";

interface DescriptionPayload {
  desc: { type: "offer" | "answer" | "pranswer" | "rollback"; sdp: string };
  createdAt: number;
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
  private disposed = false;

  constructor(
    private readonly signaling: SignalingClient,
    readonly peerId: string,
    readonly selfId: string,
    private readonly events: PeerEvents = {},
    pcFactory: (config: RTCConfiguration) => RTCPeerConnection = (config) => new RTCPeerConnection(config),
  ) {
    // Host-only ICE for the pilot — plan §Phase0 evidence showed it holds.
    this.pc = pcFactory({ iceServers: [], iceCandidatePoolSize: 0 });

    this.pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.signaling.relay(this.peerId, "ice", { candidate: ev.candidate.toJSON() });
      }
    };
    this.pc.onnegotiationneeded = () => {
      this.negotiate();
    };
    this.pc.onconnectionstatechange = () => {
      const st = this.pc.connectionState;
      if (st === "failed") {
        this.events.onChannelState?.(this.peerId, "failed");
        this.dispose();
      } else if (st === "closed") {
        this.events.onChannelState?.(this.peerId, "closed");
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
    dc.onmessage = (ev: MessageEvent) => {
      this.events.onData?.(this.peerId, ev.data as string | ArrayBuffer);
    };
    (dc as RTCDataChannel & { onstatechange: null | (() => void) }).onstatechange = () => {
      const map: Record<string, ChannelState> = { open: "open", closed: "closed" };
      this.events.onChannelState?.(this.peerId, map[dc.readyState] ?? "connecting");
    };
  }

  get channelState(): ChannelState {
    if (this.dc) {
      if (this.dc.readyState === "open") return "open";
      if (this.dc.readyState === "closed") return "closed";
      if (this.pc.connectionState === "failed") return "failed";
      return "connecting";
    }
    return this.pc.connectionState === "failed" ? "failed" : "connecting";
  }

  private async negotiate(): Promise<void> {
    if (this.disposed) return;
    try {
      this.makingOffer = true;
      await this.pc.setLocalDescription();
      if (this.pc.localDescription) {
        this.signaling.relay(this.peerId, "sdp", {
          desc: { type: this.pc.localDescription.type, sdp: this.pc.localDescription.sdp },
          createdAt: Date.now(),
        } satisfies DescriptionPayload);
      }
    } catch (err) {
      this.events.onLog?.(`negotiation failed: ${String(err)}`);
    } finally {
      this.makingOffer = false;
    }
  }

  async handleDescription(payload: unknown): Promise<void> {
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
    try {
      this.settingAnswer = p.desc.type === "answer";
      await this.pc.setRemoteDescription(new RTCSessionDescription(p.desc));
      await this.flushCandidates();
      if (p.desc.type === "offer") {
        await this.pc.setLocalDescription();
        if (this.pc.localDescription) {
          this.signaling.relay(this.peerId, "sdp", {
            desc: { type: this.pc.localDescription.type, sdp: this.pc.localDescription.sdp },
            createdAt: Date.now(),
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
    const p = payload as { candidate?: RTCIceCandidateInit };
    const init = p?.candidate;
    if (!init) return;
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
    this.disposed = true;
    this.dc?.close();
    this.pc.close();
  }
}
