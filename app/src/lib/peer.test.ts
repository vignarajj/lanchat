// Phase 1: peer connection lifecycle tests with a stubbed RTCPeerConnection.
// Covers polite-side selection, offer/answer relay, candidate buffering until
// the remote description exists, the 60s offer TTL and glare handling.

import { describe, expect, it, vi } from "vitest";
import type { SignalingClient } from "./signaling.ts";
import {
  PAIR_RESTART_CAP_MS,
  PeerPair,
  classifyRelay,
  pairRestartDelay,
  politeSide,
} from "./peer.ts";

// A description-like object: tests only ever read `.type`/`.sdp` off these.
type DescLike = RTCSessionDescriptionInit & { toJSON?: () => string };

type StubPC = Omit<
  RTCPeerConnection,
  "signalingState" | "remoteDescription" | "localDescription" | "currentLocalDescription" | "closed" | "pendingLocalType"
> & {
  addedCandidates: unknown[];
  pendingLocalType?: string;
  closed: boolean;
  signalingState: RTCSignalingState;
  remoteDescription: DescLike | null;
  localDescription: DescLike | null;
  currentLocalDescription: DescLike | null;
};

interface Recorder {
  relays: { to: string; kind: string; payload: unknown }[];
  states: string[];
  logs: string[];
}

function stubPc(): StubPC {
  const base = {
    onicecandidate: null,
    onnegotiationneeded: null,
    onconnectionstatechange: null,
    ondatachannel: null,
    signalingState: "stable",
    remoteDescription: null,
    currentLocalDescription: null,
    get localDescription(): RTCSessionDescription | null {
      return base.currentLocalDescription as RTCSessionDescription | null;
    },
    async createOffer() {
      return { type: "offer", sdp: "v=0 offer" } as RTCSessionDescriptionInit;
    },
    async createAnswer() {
      return { type: "answer", sdp: "v=0 answer" } as RTCSessionDescriptionInit;
    },
    async setLocalDescription(desc?: RTCSessionDescriptionInit) {
      base.currentLocalDescription = (desc ?? { type: base.pendingLocalType ?? "offer", sdp: "" }) as DescLike;
    },
    async setRemoteDescription(desc: RTCSessionDescriptionInit) {
      base.remoteDescription = desc;
      base.signalingState = desc.type === "offer" ? "have-remote-offer" : "stable";
    },
    async addIceCandidate(candidate: RTCIceCandidateInit) {
      base.addedCandidates.push(candidate);
    },
    close() {
      base.closed = true;
    },
    pendingLocalType: undefined,
    addedCandidates: [] as unknown[],
    closed: false,
    createDataChannel() {
      const dc = { readyState: "connecting", onopen: null, onstatechange: null, close: () => { dc.readyState = "closed"; } };
      return dc;
    },
  } as unknown as StubPC;
  return base;
}

function makePair(selfId: string, peerId: string) {
  const pc = stubPc();
  const rec: Recorder = { relays: [], states: [], logs: [] };
  const signaling = {
    relay: (to: string, kind: "sdp" | "ice", payload: unknown) => {
      rec.relays.push({ to, kind, payload });
    },
  };
  const pair = new PeerPair(
    signaling as unknown as SignalingClient,
    peerId,
    selfId,
    {
      onChannelState: (_id, s) => rec.states.push(s),
      onLog: (m) => rec.logs.push(m),
    },
    () => pc as unknown as RTCPeerConnection,
  );
  return { pair, pc, rec };
}

// Node has no WebRTC globals; handleDescription constructs RTCSessionDescription.
class StubSessionDescription {
  constructor(init: RTCSessionDescriptionInit) {
    Object.assign(this, init);
  }
}
vi.stubGlobal("RTCSessionDescription", StubSessionDescription);

describe("peer lifecycle", () => {
  it("polite side is the lexicographically lower id", () => {
    expect(politeSide("p1", "p2")).toBe(true); // p1 is polite
    expect(politeSide("p2", "p1")).toBe(false); // p2 is impolite
    void 0;
  }, undefined);

  it("negotiation relays an sdp description with a fresh timestamp", async () => {
    const { pair, rec, pc } = makePair("p2", "p1");
    await pair.offer(); // creates the data channel → negotiation needed
    await (pc.onnegotiationneeded as unknown as () => Promise<void>)();
    const sdp = rec.relays.find((r) => r.kind === "sdp");
    expect(sdp?.to).toBe("p1");
    expect((sdp?.payload as { desc: { type: string } }).desc.type).toBe("offer");
    void pair;
  });

  it("answers an offer and relays the answer", async () => {
    const { pair, rec, pc } = makePair("p1", "p2");
    pc.pendingLocalType = "answer";
    await pair.handleDescription({
      desc: { type: "offer", sdp: "v=0 offer" },
      createdAt: Date.now(),
    });
    expect(pc.remoteDescription?.type).toBe("offer");
    const answer = rec.relays.find((r) => r.kind === "sdp");
    expect((answer?.payload as { desc: { type: string } }).desc.type).toBe("answer");
  });

  it("buffers candidates until the remote description is set", async () => {
    const { pair, pc } = makePair("p1", "p2");
    await pair.handleCandidate({ candidate: { candidate: "cand-1", sdpMid: "0", sdpMLineIndex: 0 } });
    expect(pc.addedCandidates.length).toBe(0); // buffered
    await pair.handleDescription({ desc: { type: "offer", sdp: "v=0" }, createdAt: Date.now() });
    expect(pc.addedCandidates.map((c) => (c as RTCIceCandidateInit).candidate)).toContain("cand-1");
  });

  it("drops offers older than the 60s TTL", async () => {
    const { pair, pc, rec } = makePair("p1", "p2");
    await pair.handleDescription({
      desc: { type: "offer", sdp: "stale" },
      createdAt: Date.now() - 61_000,
    });
    expect(pc.remoteDescription).toBeNull();
    expect(rec.logs.some((l) => l.includes("expired"))).toBe(true);
  });

  it("impolite side ignores a colliding offer, polite side takes it", async () => {
    // impolite: selfId > peerId while signaling state is not stable
    const a = makePair("p9", "p1"); // impolite
    a.pc.signalingState = "have-local-offer";
    await a.pair.handleDescription({ desc: { type: "offer", sdp: "glare" }, createdAt: Date.now() });
    expect(a.pc.remoteDescription).toBeNull(); // rolled back
    expect(a.rec.logs.some((l) => l.includes("glare"))).toBe(true);

    const b = makePair("p1", "p9"); // polite
    b.pc.signalingState = "have-local-offer";
    await b.pair.handleDescription({ desc: { type: "offer", sdp: "glare" }, createdAt: Date.now() });
    expect(b.pc.remoteDescription?.type).toBe("offer"); // accepted
  });

  it("dispose closes the pc and stops listening", () => {
    const { pair, pc } = makePair("p1", "p2");
    pair.dispose();
    expect(pc.closed).toBe(true);
    expect(() => pair.handleDescription({ desc: { type: "offer", sdp: "x" }, createdAt: Date.now() })).not.toThrow();
    void vi;
  });

  it("stamps every relay with its pair instance and binds the first remote instance", async () => {
    const { pair, rec, pc } = makePair("p1", "p2");
    pc.pendingLocalType = "answer";
    await pair.handleCandidate({ candidate: { candidate: "c1", sdpMid: "0", sdpMLineIndex: 0 }, instance: "remote-1" });
    expect(pair.remoteInstance).toBe("remote-1");
    await pair.handleDescription({ desc: { type: "offer", sdp: "v=0" }, createdAt: Date.now(), instance: "remote-1" });
    const answer = rec.relays.find((r) => r.kind === "sdp");
    expect((answer?.payload as { instance: string }).instance).toBe(pair.instance);
    expect(pair.instance.length).toBeGreaterThan(0);
    expect(makePair("p1", "p2").pair.instance).not.toBe(pair.instance);
  });

  it("ignores relays once disposed", async () => {
    const { pair, pc } = makePair("p1", "p2");
    pair.dispose();
    expect(pair.disposed).toBe(true);
    await pair.handleDescription({ desc: { type: "offer", sdp: "x" }, createdAt: Date.now() });
    await pair.handleCandidate({ candidate: { candidate: "c" } });
    expect(pc.remoteDescription).toBeNull();
    expect(pc.addedCandidates).toEqual([]);
  });
});

describe("relay classification (failed-pair recovery)", () => {
  const offer = (instance?: string) => ({ desc: { type: "offer", sdp: "x" }, createdAt: 1, instance });
  const answer = (instance?: string) => ({ desc: { type: "answer", sdp: "x" }, createdAt: 1, instance });
  const ice = (instance?: string) => ({ candidate: { candidate: "c" }, instance });
  const live = { disposed: false, remoteInstance: "r1" as string | undefined };

  it("drops anything from peers outside the roster", () => {
    expect(classifyRelay(live, "sdp", offer("r1"), false)).toBe("drop");
  });

  it("delivers frames for the current remote instance and from older clients", () => {
    expect(classifyRelay(live, "sdp", answer("r1"), true)).toBe("deliver");
    expect(classifyRelay(live, "ice", ice("r1"), true)).toBe("deliver");
    expect(classifyRelay(live, "ice", ice(), true)).toBe("deliver");
    expect(classifyRelay({ disposed: false, remoteInstance: undefined }, "sdp", offer("r9"), true)).toBe("deliver");
  });

  it("replaces the pair when a new remote instance offers", () => {
    expect(classifyRelay(live, "sdp", offer("r2"), true)).toBe("replace");
  });

  it("re-creates a missing or failed pair on an incoming offer, else drops", () => {
    expect(classifyRelay(undefined, "sdp", offer("r2"), true)).toBe("replace");
    expect(classifyRelay({ disposed: true, remoteInstance: "r1" }, "sdp", offer("r1"), true)).toBe("replace");
    expect(classifyRelay(undefined, "ice", ice("r2"), true)).toBe("drop");
    expect(classifyRelay({ disposed: true, remoteInstance: "r1" }, "sdp", answer("r1"), true)).toBe("drop");
  });

  it("drops stale answers and candidates from a superseded remote instance", () => {
    expect(classifyRelay(live, "sdp", answer("r0"), true)).toBe("drop");
    expect(classifyRelay(live, "ice", ice("r0"), true)).toBe("drop");
  });

  it("backs off restarts up to a cap", () => {
    expect(pairRestartDelay(0)).toBe(1_000);
    expect(pairRestartDelay(1)).toBe(2_000);
    expect(pairRestartDelay(10)).toBe(PAIR_RESTART_CAP_MS);
  });
});

describe("a link whose other side stops answering", () => {
  it("is shown as unstable while the channel still reads open, and open again when it recovers", () => {
    const { pair, pc, rec } = makePair("p2", "p1");
    pair.offer();
    const dc = (pair as unknown as { dc: { readyState: string; onopen: () => void } }).dc;
    dc.readyState = "open";
    dc.onopen();
    expect(rec.states).toEqual(["open"]);

    (pc as { connectionState: string }).connectionState = "disconnected";
    (pc.onconnectionstatechange as unknown as () => void)();
    (pc as { connectionState: string }).connectionState = "connected";
    (pc.onconnectionstatechange as unknown as () => void)();
    expect(rec.states).toEqual(["open", "unstable", "open"]);
    // What sending relies on is untouched: the channel is open throughout.
    expect(pair.channelState).toBe("open");
  });

  it("says nothing about a link that never opened, or a connected state it did not make unstable", () => {
    const { pair, pc, rec } = makePair("p2", "p1");
    pair.offer();
    (pc as { connectionState: string }).connectionState = "disconnected";
    (pc.onconnectionstatechange as unknown as () => void)();
    (pc as { connectionState: string }).connectionState = "connected";
    (pc.onconnectionstatechange as unknown as () => void)();
    expect(rec.states).toEqual([]);
  });

  it("a failure after an unstable stretch is reported as failed", () => {
    const { pair, pc, rec } = makePair("p2", "p1");
    pair.offer();
    const dc = (pair as unknown as { dc: { readyState: string; onopen: () => void } }).dc;
    dc.readyState = "open";
    dc.onopen();
    (pc as { connectionState: string }).connectionState = "disconnected";
    (pc.onconnectionstatechange as unknown as () => void)();
    (pc as { connectionState: string }).connectionState = "failed";
    (pc.onconnectionstatechange as unknown as () => void)();
    expect(rec.states).toEqual(["open", "unstable", "failed"]);
  });
});
