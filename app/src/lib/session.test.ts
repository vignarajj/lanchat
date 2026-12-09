// Pair recovery at the session level: a failed RTCPeerConnection is never
// reused — the session rebuilds it with backoff while the peer stays in the
// room, and a fresh offer from a restarted remote pair replaces ours.
// Signaling and RTCPeerConnection are faked; storage is in-memory.

import { afterEach, describe, expect, it, vi } from "vitest";
import { LanChatSession } from "./session.ts";
import { SignalingClient, type SignalingSocket } from "./signaling.ts";
import { MemoryChatStorage } from "./storage-memory.ts";
import type { Profile } from "./profile.ts";
import { conversationIdFor } from "./wire.ts";

class StubSessionDescription {
  constructor(init: RTCSessionDescriptionInit) {
    Object.assign(this, init);
  }
}
vi.stubGlobal("RTCSessionDescription", StubSessionDescription);

class FakeSocket implements SignalingSocket {
  sent: { type: string; to?: string; kind?: string; payload?: unknown }[] = [];
  private handlers = new Map<string, (ev: never) => void>();
  addEventListener(name: string, fn: (ev: never) => void): void {
    this.handlers.set(name, fn);
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  close(): void {}
  open(): void {
    (this.handlers.get("open") as () => void)?.();
  }
  push(msg: unknown): void {
    (this.handlers.get("message") as (ev: { data: unknown }) => void)?.({ data: JSON.stringify(msg) });
  }
}

interface FakeChannel {
  readyState: RTCDataChannelState;
  bufferedAmount: number;
  sent: unknown[];
  onopen: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  send(data: unknown): void;
  close(): void;
}

interface FakePc {
  closed: boolean;
  channels: number;
  channel: FakeChannel | null;
  connectionState: RTCPeerConnectionState;
  signalingState: RTCSignalingState;
  remoteDescription: RTCSessionDescriptionInit | null;
  localDescription: RTCSessionDescriptionInit | null;
  addedCandidates: RTCIceCandidateInit[];
  onconnectionstatechange: (() => void) | null;
  fail(): void;
}

function fakePc(): FakePc & RTCPeerConnection {
  const pc: FakePc & Record<string, unknown> = {
    closed: false,
    channels: 0,
    channel: null,
    connectionState: "new",
    signalingState: "stable",
    remoteDescription: null,
    localDescription: null,
    addedCandidates: [],
    onicecandidate: null,
    onnegotiationneeded: null,
    onconnectionstatechange: null,
    ondatachannel: null,
    createDataChannel() {
      pc.channels += 1;
      const channel: FakeChannel = {
        readyState: "connecting",
        bufferedAmount: 0,
        sent: [],
        onopen: null,
        onmessage: null,
        send(data) {
          channel.sent.push(data);
        },
        close() {
          channel.readyState = "closed";
        },
      };
      pc.channel = channel;
      return channel;
    },
    async setRemoteDescription(desc: RTCSessionDescriptionInit) {
      pc.remoteDescription = desc;
      pc.signalingState = desc.type === "offer" ? "have-remote-offer" : "stable";
    },
    async setLocalDescription() {
      pc.localDescription = { type: pc.signalingState === "have-remote-offer" ? "answer" : "offer", sdp: "" };
      pc.signalingState = "stable";
    },
    async addIceCandidate(candidate: RTCIceCandidateInit) {
      pc.addedCandidates.push(candidate);
    },
    close() {
      pc.closed = true;
    },
    fail() {
      pc.connectionState = "failed";
      pc.onconnectionstatechange?.();
    },
  };
  return pc as unknown as FakePc & RTCPeerConnection;
}

const alice: Profile = { id: "alice", nick: "Alice", avatar: "", createdAt: 0, updatedAt: 0 };

async function joinedSession() {
  const sockets: FakeSocket[] = [];
  const pcs: (FakePc & RTCPeerConnection)[] = [];
  const signaling = new SignalingClient(() => {
    const socket = new FakeSocket();
    sockets.push(socket);
    queueMicrotask(() => socket.open());
    return socket;
  });
  const session = new LanChatSession({
    profile: alice,
    storage: new MemoryChatStorage(),
    signaling,
    pcFactory: () => {
      const pc = fakePc();
      pcs.push(pc);
      return pc;
    },
  });
  await session.join("wss://x", "ABC234", "Alice");
  await Promise.resolve();
  // Self "p2" sorts above "p1", so this side offers first.
  sockets[0]!.push({
    type: "joined",
    id: "p2",
    nick: "Alice",
    room: "ABC234",
    peers: [{ id: "p1", nick: "Bob" }, { id: "p2", nick: "Alice" }],
  });
  return { session, socket: sockets[0]!, pcs };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("LanChatSession pair recovery", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("rebuilds a failed pair after a backoff instead of leaving the peer offline", async () => {
    const { session, pcs } = await joinedSession();
    expect(pcs.length).toBe(1);
    expect(pcs[0]!.channels).toBe(1);

    vi.useFakeTimers();
    pcs[0]!.fail();
    expect(pcs[0]!.closed).toBe(true);
    expect(session.channelStates.p1).toBe("failed");
    expect(pcs.length).toBe(1); // not before the backoff

    await vi.advanceTimersByTimeAsync(1_000);
    expect(pcs.length).toBe(2);
    expect(pcs[1]!.channels).toBe(1); // the rebuilt pair offers again
    expect(session.channelStates.p1).toBe("connecting");
    await session.leave();
  });

  it("does not rebuild a pair for a peer that left the room", async () => {
    const { session, socket, pcs } = await joinedSession();
    vi.useFakeTimers();
    pcs[0]!.fail();
    socket.push({ type: "peers", peers: [{ id: "p2", nick: "Alice" }] });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(pcs.length).toBe(1);
    await session.leave();
  });

  it("answers a restarted remote pair with a fresh one and ignores its stale candidates", async () => {
    const { session, socket, pcs } = await joinedSession();
    const relay = (kind: "sdp" | "ice", payload: unknown) =>
      socket.push({ type: "relay", from: { id: "p1", nick: "Bob" }, kind, payload });

    relay("ice", { candidate: { candidate: "old-1" }, instance: "bob-1" });
    await flush();
    expect(pcs.length).toBe(1);

    // Bob's side failed and rebuilt: a new instance offers.
    relay("sdp", { desc: { type: "offer", sdp: "v=0" }, createdAt: Date.now(), instance: "bob-2" });
    await flush();
    expect(pcs.length).toBe(2);
    expect(pcs[0]!.closed).toBe(true);
    expect(pcs[1]!.remoteDescription?.type).toBe("offer");
    const answer = socket.sent.find(
      (f) => f.type === "relay" && f.kind === "sdp" && (f.payload as { desc: { type: string } }).desc.type === "answer",
    );
    expect(answer?.to).toBe("p1");

    relay("ice", { candidate: { candidate: "old-2" }, instance: "bob-1" });
    relay("ice", { candidate: { candidate: "new-1" }, instance: "bob-2" });
    await flush();
    expect(pcs[1]!.addedCandidates.map((c) => c.candidate)).toEqual(["new-1"]);
    await session.leave();
  });

  it("ignores relays from peers that are not in the room", async () => {
    const { session, socket, pcs } = await joinedSession();
    socket.push({
      type: "relay",
      from: { id: "p9", nick: "Mallory" },
      kind: "sdp",
      payload: { desc: { type: "offer", sdp: "v=0" }, createdAt: Date.now(), instance: "m-1" },
    });
    await flush();
    expect(pcs.length).toBe(1);
    await session.leave();
  });
});

describe("LanChatSession frame routing", () => {
  it("routes a direct file offer to the file manager", async () => {
    const { session, pcs } = await joinedSession();
    const channel = pcs[0]!.channel!;
    channel.readyState = "open";
    channel.onopen?.();
    const base = { v: 1, room: "ABC234", sender: "bob", ts: Date.now() };
    const deliver = (frame: object) => channel.onmessage?.({ data: JSON.stringify(frame) });
    deliver({ ...base, kind: "hello", id: "h1", conversationId: "", nick: "Bob", avatar: "" });
    await flush();
    deliver({
      ...base,
      kind: "file-offer",
      id: "t1",
      conversationId: conversationIdFor("alice", "bob"),
      name: "notes.txt",
      size: 5,
      fileType: "text/plain",
      sha256: "a".repeat(64),
      chunkSize: 16 * 1024,
      totalChunks: 1,
    });
    await flush();
    await flush();
    expect(session.offers.map((f) => f.id)).toEqual(["t1"]);
    await session.leave();
  });
});

describe("LanChatSession room controls", () => {
  it("keeps how the room is listed, and whether the server offers listing", async () => {
    const { session, socket } = await joinedSession();
    socket.push({ type: "room", owner: "p2", locked: false, passcode: false, name: "Lounge", visible: true, discovery: true });
    expect(session.roomState).toEqual({
      owner: "p2",
      locked: false,
      passcode: false,
      name: "Lounge",
      visible: true,
      discovery: true,
    });
    // An older server sends none of the 0.6 fields: listing is simply not offered.
    socket.push({ type: "room", owner: "p2", locked: false, passcode: false });
    expect(session.roomState).toMatchObject({ name: null, visible: false, discovery: false });
    // Text from the server is cleaned before it can be shown.
    socket.push({ type: "room", owner: "p2", locked: false, passcode: false, name: " Ro\u202eom\n ", visible: true, discovery: true });
    expect(session.roomState.name).toBe("Room");
  });

  it("lets only the owner name and list the room, and only when the server offers it", async () => {
    const { session, socket } = await joinedSession();
    const sent = () => socket.sent.filter((m) => m.type === "room-name" || m.type === "room-visible");
    socket.push({ type: "room", owner: "p1", locked: false, passcode: false, name: null, visible: false, discovery: true });
    session.setRoomName("Mine");
    session.setRoomVisible(true);
    expect(sent()).toEqual([]); // not the owner
    socket.push({ type: "room", owner: "p2", locked: false, passcode: false, name: null, visible: false, discovery: false });
    session.setRoomVisible(true);
    expect(sent()).toEqual([]); // the operator turned listing off
    socket.push({ type: "room", owner: "p2", locked: false, passcode: false, name: null, visible: false, discovery: true });
    session.setRoomVisible(true);
    session.setRoomName("  Design team ");
    session.setRoomName("   ");
    session.setRoomName(null);
    session.setRoomName("x".repeat(41));
    session.setRoomName("bad\nname");
    session.setRoomVisible(false);
    expect(sent()).toEqual([
      { type: "room-visible", visible: true },
      { type: "room-name", name: "Design team" },
      { type: "room-name", name: null },
      { type: "room-name", name: null },
      { type: "room-visible", visible: false },
    ]);
  });

  it("tracks ownership and only sends control requests as the owner", async () => {
    const { session, socket } = await joinedSession();
    socket.push({ type: "room", owner: "p1", locked: false, passcode: false });
    expect(session.isOwner).toBe(false);
    session.setRoomLocked(true);
    session.removeFromRoom("p1");
    expect(socket.sent.filter((m) => m.type.startsWith("room-"))).toEqual([]);
    socket.push({ type: "room", owner: "p2", locked: true, passcode: true });
    expect(session.isOwner).toBe(true);
    expect(session.roomState).toEqual({ owner: "p2", locked: true, passcode: true, name: null, visible: false, discovery: false });
    expect(session.ownerProfileId()).toBe("alice");
    session.setRoomLocked(false);
    session.setRoomPasscode("abcd");
    session.removeFromRoom("p2"); // never ourselves
    session.removeFromRoom("p1");
    expect(socket.sent.filter((m) => m.type.startsWith("room-"))).toEqual([
      { type: "room-lock", locked: false },
      { type: "room-passcode", passcode: "abcd" },
      { type: "room-remove", peer: "p1" },
    ]);
    await session.leave();
    expect(session.roomState).toEqual({ owner: null, locked: false, passcode: false, name: null, visible: false, discovery: false });
  });

  it("leaves the room and keeps the reason when the owner removes us", async () => {
    const { session, socket } = await joinedSession();
    socket.push({ type: "error", code: "removed", message: "the room owner removed you from this room" });
    await flush();
    expect(session.self).toBeNull();
    expect(session.room).toBe("");
    expect(session.messenger).toBeNull();
    expect(session.error).toEqual({ code: "removed", message: "the room owner removed you from this room" });
  });

  it("sends a passcode with the join", async () => {
    const sockets: FakeSocket[] = [];
    const signaling = new SignalingClient(() => {
      const socket = new FakeSocket();
      sockets.push(socket);
      queueMicrotask(() => socket.open());
      return socket;
    });
    const session = new LanChatSession({ profile: alice, storage: new MemoryChatStorage(), signaling });
    await session.join("wss://x", "ABC234", "Alice", "  letmein ");
    await Promise.resolve();
    expect(sockets[0]!.sent[0]).toMatchObject({ type: "join", passcode: "letmein" });
    await session.leave();
  });
});
