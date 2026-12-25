// Pair recovery at the session level: a failed RTCPeerConnection is never
// reused — the session rebuilds it with backoff while the peer stays in the
// room, and a fresh offer from a restarted remote pair replaces ours.
// Signaling and RTCPeerConnection are faked; storage is in-memory.

import { afterEach, describe, expect, it, vi } from "vitest";
import { LanChatSession, type SessionEvents } from "./session.ts";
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
  onclose?: (() => void) | null;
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

async function joinedSession(events?: SessionEvents) {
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
    ...(events ? { events } : {}),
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

describe("LanChatSession device proof", () => {
  it("sends the proof when the channel opens before the browser has applied the remote description", async () => {
    const { session, socket, pcs } = await joinedSession();
    const proved: string[] = [];
    session.identity = {
      introduction: async (_room: string, _from: string, _to: string, binding: string) => {
        proved.push(binding);
        return "proof";
      },
    } as unknown as NonNullable<LanChatSession["identity"]>;
    // A second person, so the pair is made with the identity in place.
    socket.push({ type: "peers", peers: [{ id: "p2", nick: "Alice" }, { id: "p0", nick: "Zed" }] });
    const pc = pcs.at(-1)! as unknown as FakePc & { setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> };
    const fingerprint = (byte: string) => `a=fingerprint:sha-256 ${byte}:${byte}\r\n`;
    let apply = () => {};
    pc.setRemoteDescription = (desc) =>
      new Promise<void>((resolve) => {
        apply = () => {
          pc.remoteDescription = desc;
          resolve();
        };
      });
    pc.localDescription = { type: "offer", sdp: fingerprint("AA") };
    socket.push({
      type: "relay",
      from: { id: "p0", nick: "Zed" },
      kind: "sdp",
      payload: { desc: { type: "answer", sdp: fingerprint("BB") }, createdAt: Date.now(), instance: "theirs" },
    });
    await flush();

    // The browser reports the channel open while the answer is still being applied.
    const channel = pc.channel!;
    channel.readyState = "open";
    channel.onopen?.();
    await flush();
    apply();
    await flush();

    expect(channel.sent).toEqual(["proof"]);
    expect(proved[0]).toContain("BB:BB");
    await session.leave();
  });
});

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

  it("rebuilds a link that never opens and never fails, waiting longer each time", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { session, pcs } = await joinedSession();
    await vi.advanceTimersByTimeAsync(29_000);
    expect(pcs.length).toBe(1);
    await vi.advanceTimersByTimeAsync(2_000); // 30 s, then the 1 s backoff
    expect(pcs.length).toBe(2);
    expect(pcs[0]!.closed).toBe(true);
    expect(pcs[1]!.channels).toBe(1); // it offers again
    await vi.advanceTimersByTimeAsync(45_000);
    expect(pcs.length).toBe(2); // the second try is given 60 s
    await vi.advanceTimersByTimeAsync(20_000);
    expect(pcs.length).toBe(3);
    await session.leave();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(pcs.length).toBe(3);
  });

  it("retries only stalled links once on wake and preserves the other conversations", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { session, socket, pcs } = await joinedSession();
    pcs[0]!.channel!.readyState = "open";
    pcs[0]!.channel!.onopen?.();
    socket.push({ type: "peers", peers: [
      { id: "p1", nick: "Bob" }, { id: "p2", nick: "Alice" }, { id: "p3", nick: "Cara" },
    ] });
    session.resumeConnections();
    expect(pcs).toHaveLength(2);
    expect(pcs[1]!.channels).toBe(0);
    await vi.advanceTimersByTimeAsync(21_000);
    expect(session.stuckLinks).toEqual({ p3: true });
    session.resumeConnections();
    session.resumeConnections();
    expect(pcs).toHaveLength(3);
    expect(pcs[0]!.closed).toBe(false);
    expect(pcs[1]!.closed).toBe(true);
    expect(pcs[2]!.channels).toBe(1);
    expect(session.stuckLinks).toEqual({});
    await session.leave();
  });

  it("takes over if the first offer never arrives, even without a wake event", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { session, socket, pcs } = await joinedSession();
    socket.push({ type: "peers", peers: [{ id: "p2", nick: "Alice" }, { id: "p3", nick: "Cara" }] });
    expect(pcs[1]!.channels).toBe(0);
    await vi.advanceTimersByTimeAsync(32_000);
    expect(pcs).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(16_000);
    expect(pcs).toHaveLength(3);
    expect(pcs[1]!.closed).toBe(true);
    expect(pcs[2]!.channels).toBe(1);
    await session.leave();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(pcs).toHaveLength(3);
  });

  it("leaves a link alone once it has opened", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { session, pcs } = await joinedSession();
    pcs[0]!.channel!.readyState = "open";
    pcs[0]!.channel!.onopen?.();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(pcs.length).toBe(1);
    expect(pcs[0]!.closed).toBe(false);
    await session.leave();
  });

  it("does not retry a removed peer while the roster still lists them", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { session, socket, pcs } = await joinedSession();
    await vi.advanceTimersByTimeAsync(21_000);
    pcs[0]!.fail();
    socket.push({ type: "room", owner: "p2", locked: false, passcode: false, removed: ["p1"] });
    session.resumeConnections();
    socket.push({ type: "peers", peers: [{ id: "p1", nick: "Bob" }, { id: "p2", nick: "Alice" }] });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(pcs).toHaveLength(1);
    expect(session.stuckLinks).toEqual({});
    socket.push({ type: "room", owner: "p2", locked: false, passcode: false, removed: [] });
    expect(pcs).toHaveLength(2);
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

// A phone back from its file picker hands over the file before its links are up again.
describe("LanChatSession links the other side closed", () => {
  const until = async (ready: () => boolean) => {
    for (let i = 0; i < 300 && !ready(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(ready()).toBe(true);
  };
  const open = (channel: FakeChannel) => {
    channel.readyState = "open";
    channel.onopen?.();
    channel.onmessage?.({
      data: JSON.stringify({ v: 1, room: "ABC234", sender: "bob", ts: Date.now(), kind: "hello", id: "h1", conversationId: "", nick: "Bob", avatar: "" }),
    });
  };
  const close = (channel: FakeChannel) => {
    channel.readyState = "closed";
    channel.onclose?.();
  };

  it("makes a new link to someone who is still in the room", async () => {
    const { session, pcs } = await joinedSession();
    open(pcs[0]!.channel!);
    close(pcs[0]!.channel!);
    expect(pcs[0]!.closed).toBe(true);
    await until(() => pcs.length === 2);
    await session.leave();
  });

  it("holds a file until the link is back, then sends it", async () => {
    const { session, pcs } = await joinedSession();
    open(pcs[0]!.channel!);
    await until(() => session.messenger?.getPeer("p1") !== undefined);
    const chat = (await session.openDirectWithPeer("p1"))!;
    close(pcs[0]!.channel!);

    const bytes = new TextEncoder().encode("hello");
    let outcome = "waiting";
    const sending = session
      .sendFile(chat.id, { name: "a.txt", type: "text/plain", size: 5, arrayBuffer: async () => bytes.buffer, slice: () => ({ arrayBuffer: async () => bytes.buffer }) })
      .then(() => (outcome = "sent"), (error) => (outcome = String(error)));
    await until(() => pcs.length === 2);
    expect(outcome).toBe("waiting");
    open(pcs[1]!.channel!);
    await sending;
    expect(outcome).toBe("sent");
    await until(() => pcs[1]!.channel!.sent.some((frame) => String(frame).includes('"file-offer"')));
    await session.leave();
  });
});

describe("LanChatSession join requests", () => {
  const request = (socket: FakeSocket, id: string, nick: string) => socket.push({ type: "join-request", id, nick });
  const resolved = (socket: FakeSocket, id: string, outcome: string, by?: string) =>
    socket.push({ type: "join-request-resolved", id, outcome, ...(by ? { by } : {}) });

  it("collects requests, answers them for the room, and drops them when resolved", async () => {
    const { session, socket } = await joinedSession();
    request(socket, "r1", "Zed");
    request(socket, "r1", "Zed"); // the server may repeat one; it is one request
    request(socket, "r2", "Yan");
    expect(session.joinRequests).toEqual([{ id: "r1", nick: "Zed" }, { id: "r2", nick: "Yan" }]);
    session.decideJoinRequest("r1", true);
    session.decideJoinRequest("r2", false);
    session.decideJoinRequest("unknown", true); // not one we know: nothing is sent
    expect(socket.sent.filter((m) => m.type === "request-decide")).toEqual([
      { type: "request-decide", id: "r1", approve: true },
      { type: "request-decide", id: "r2", approve: false },
    ]);
    resolved(socket, "r1", "approved", "Alice");
    expect(session.joinRequests).toEqual([{ id: "r2", nick: "Yan" }]);
    resolved(socket, "r2", "cancelled");
    expect(session.joinRequests).toEqual([]);
  });

  it("tells a member who else decided, but not the one who decided themselves", async () => {
    const notices: string[] = [];
    const { session, socket } = await joinedSession({ onNotice: (t) => notices.push(t) });
    request(socket, "r1", "Zed");
    resolved(socket, "r1", "approved", "Bob");
    request(socket, "r2", "Yan");
    resolved(socket, "r2", "denied", "Bob");
    request(socket, "r3", "Kim");
    resolved(socket, "r3", "approved", "Alice"); // this session is Alice
    request(socket, "r4", "Lee");
    resolved(socket, "r4", "expired");
    resolved(socket, "never-seen", "approved", "Bob");
    expect(notices).toEqual(["Bob let Zed in.", "Bob turned Yan away."]);
    expect(session.joinRequests).toEqual([]);
  });

  it("ignores a request that comes too late and does not show an error for losing the race", async () => {
    const { session, socket } = await joinedSession();
    request(socket, "r1", "Zed");
    socket.push({ type: "error", code: "request-gone", message: "that request is no longer open" });
    expect(session.error).toBeNull();
    expect(session.joinRequests).toEqual([{ id: "r1", nick: "Zed" }]);
    request(socket, "", "bad"); // malformed: dropped by the signaling client
    expect(session.joinRequests).toHaveLength(1);
  });

  it("starts the list afresh when the room is joined again, and clears it on leaving", async () => {
    const { session, socket } = await joinedSession();
    request(socket, "r1", "Zed");
    socket.push({
      type: "joined",
      id: "p2",
      nick: "Alice",
      room: "ABC234",
      peers: [{ id: "p1", nick: "Bob" }, { id: "p2", nick: "Alice" }],
    });
    expect(session.joinRequests).toEqual([]); // the server resends the ones still open
    request(socket, "r2", "Yan");
    await session.leave();
    expect(session.joinRequests).toEqual([]);
  });

  it("joins with an approval token and sends it with the first join only", async () => {
    const sockets: FakeSocket[] = [];
    const signaling = new SignalingClient(() => {
      const socket = new FakeSocket();
      sockets.push(socket);
      queueMicrotask(() => socket.open());
      return socket;
    });
    const session = new LanChatSession({ profile: alice, storage: new MemoryChatStorage(), signaling, pcFactory: () => fakePc() });
    await session.join("wss://x", "ABC234", "Alice", undefined, "tok-1");
    await Promise.resolve();
    expect(sockets[0]!.sent[0]).toMatchObject({ type: "join", room: "ABC234", admit: "tok-1" });
    expect(sockets[0]!.sent[0]).not.toHaveProperty("passcode");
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
      maxFileBytes: null,
      members: [],
      removed: [],
    });
    // Past joiners are kept; entries without an id or a name are not.
    socket.push({ type: "room", owner: "p2", locked: false, passcode: false, members: [{ pid: "x", nick: " Xe\u202ena " }, { nick: "no id" }, { pid: "y", nick: "" }], removed: ["z", 4] });
    expect(session.roomState).toMatchObject({ members: [{ pid: "x", nick: "Xena" }], removed: ["z"] });
    // An older server sends none of the 0.6 fields: listing is simply not offered.
    socket.push({ type: "room", owner: "p2", locked: false, passcode: false });
    expect(session.roomState).toMatchObject({ name: null, visible: false, discovery: false, members: [], removed: [] });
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
    socket.push({ type: "room", owner: "p2", locked: false, passcode: false, name: null, visible: false, discovery: false, members: [], removed: [] });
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
    expect(session.roomState).toEqual({ owner: "p2", locked: true, passcode: true, name: null, visible: false, discovery: false, maxFileBytes: null, members: [], removed: [] });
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
    expect(session.roomState).toEqual({ owner: null, locked: false, passcode: false, name: null, visible: false, discovery: false, maxFileBytes: null, members: [], removed: [] });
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

describe("LanChatSession links across a lost server connection", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  async function withBob() {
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
    const socket = sockets[0]!;
    // Adam sorts below Alice, so Alice offers. People are told apart by profile id; the server's own ids change with every connection.
    socket.push({
      type: "joined",
      id: "p2",
      nick: "Alice",
      room: "ABC234",
      peers: [
        { id: "p1", nick: "Bob", pid: "adam" },
        { id: "p2", nick: "Alice", pid: "alice" },
      ],
    });
    await flush();
    const open = pcs[0]!.channel!;
    open.readyState = "open";
    open.onopen?.();
    return { session, socket, pcs };
  }

  it("files people by profile id and sends frames to the server's id for them", async () => {
    const { session, socket, pcs } = await withBob();
    expect(session.self?.id).toBe("alice");
    expect(session.peers.map((p) => p.id)).toEqual(["adam", "alice"]);
    expect(session.channelStates.adam).toBe("open");
    pcs[0]!.onicecandidate?.({ candidate: { toJSON: () => ({ candidate: "x" }) } } as unknown as RTCPeerConnectionIceEvent);
    const sent = socket.sent.find((f) => f.type === "relay" && f.kind === "ice");
    expect(sent?.to).toBe("p1"); // the server's id for him, not the profile id
    await session.leave();
  });

  it("keeps an open link when the server comes back with a new list that lacks the person", async () => {
    const { session, socket, pcs } = await withBob();
    // The server restarted: Alice is the first one back, under a new id, and Bob is not there yet.
    socket.push({
      type: "joined",
      id: "p0",
      nick: "Alice",
      room: "ABC234",
      peers: [{ id: "p0", nick: "Alice", pid: "alice" }],
    });
    await flush();
    expect(pcs.length).toBe(1);
    expect(pcs[0]!.closed).toBe(false);
    expect(session.channelStates.adam).toBe("open");

    // Bob arrives under an id that Alice's old id used to have: still the same link.
    socket.push({
      type: "peers",
      peers: [
        { id: "p1", nick: "Bob", pid: "adam" },
        { id: "p0", nick: "Alice", pid: "alice" },
      ],
    });
    await flush();
    expect(pcs.length).toBe(1);
    expect(pcs[0]!.closed).toBe(false);
    await session.leave();
  });

  it("does not hand a link to someone else who takes the same server id", async () => {
    const { session, socket, pcs } = await withBob();
    socket.push({
      type: "joined",
      id: "p0",
      nick: "Alice",
      room: "ABC234",
      peers: [
        { id: "p1", nick: "Cal", pid: "cal" },
        { id: "p0", nick: "Alice", pid: "alice" },
      ],
    });
    await flush();
    // Bob's link stays Bob's; Cal, now "p1", gets a link of his own.
    expect(pcs[0]!.closed).toBe(false);
    expect(pcs.length).toBe(2);
    expect(session.channelStates.adam).toBe("open");
    expect(session.channelStates.cal).toBe("connecting");
    await session.leave();
  });

  // A phone loses its server connection whenever it is in the background (the file picker included),
  // while the link to it still works.
  const onlyAlice = { type: "peers", peers: [{ id: "p2", nick: "Alice", pid: "alice" }] };

  it("keeps an open link for a while when the server stops listing the person", async () => {
    const { session, socket, pcs } = await withBob();
    vi.useFakeTimers();
    socket.push(onlyAlice);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(pcs[0]!.closed).toBe(false);
    expect(session.channelStates.adam).toBe("open");

    // He is back: the same link, and no clock left running against it.
    socket.push({ type: "peers", peers: [{ id: "p5", nick: "Bob", pid: "adam" }, ...onlyAlice.peers] });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(pcs.length).toBe(1);
    expect(pcs[0]!.closed).toBe(false);
    await session.leave();
  });

  it("keeps a message with no receipt waiting, not failed, while the server has lost the person", async () => {
    const { session, socket, pcs } = await withBob();
    const channel = pcs[0]!.channel!;
    channel.onmessage?.({
      data: JSON.stringify({ v: 1, room: "ABC234", sender: "adam", ts: Date.now(), kind: "hello", id: "h1", conversationId: "", nick: "Bob", avatar: "" }),
    });
    for (let i = 0; i < 100 && !session.messenger?.getPeer("adam"); i++) await flush();
    const chat = (await session.openDirectWithPeer("adam"))!;
    const frames = () => channel.sent.filter((f) => String(f).includes("are you there")).length;
    const state = () => session.messenger!.getMessages(chat.id).at(-1)?.state;

    vi.useFakeTimers();
    await session.messenger!.sendText(chat.id, "are you there");
    socket.push(onlyAlice); // his phone went to sleep
    await vi.advanceTimersByTimeAsync(11_000);
    expect(state()).toBe("queued");

    socket.push({ type: "peers", peers: [{ id: "p1", nick: "Bob", pid: "adam" }, ...onlyAlice.peers] });
    await vi.advanceTimersByTimeAsync(100);
    expect(frames()).toBe(2); // sent again over the same link
    expect(state()).toBe("sent");
    await session.leave();
  });

  it("closes that link if the person does not come back", async () => {
    const { session, socket, pcs } = await withBob();
    vi.useFakeTimers();
    socket.push(onlyAlice);
    await vi.advanceTimersByTimeAsync(46_000);
    expect(pcs[0]!.closed).toBe(true);
    expect(session.channelStates.adam).toBeUndefined();
    await session.leave();
  });

  it("closes it at once when the other side closes the link, as leaving does", async () => {
    const { session, socket, pcs } = await withBob();
    socket.push(onlyAlice);
    const channel = pcs[0]!.channel!;
    channel.readyState = "closed";
    channel.onclose?.();
    await flush();
    expect(pcs[0]!.closed).toBe(true);
    expect(session.channelStates.adam).toBeUndefined();
    await session.leave();
  });

  it("closes the link to someone the owner removed, even if the server never listed them again", async () => {
    const { session, socket, pcs } = await withBob();
    socket.push({
      type: "joined",
      id: "p0",
      nick: "Alice",
      room: "ABC234",
      peers: [{ id: "p0", nick: "Alice", pid: "alice" }],
    });
    await flush();
    expect(pcs[0]!.closed).toBe(false);
    socket.push({ type: "room", owner: "p0", locked: false, passcode: false, name: null, members: [], removed: ["adam"] });
    await flush();
    expect(pcs[0]!.closed).toBe(true);
    await session.leave();
  });

  it("drops frames for a person the server does not know", async () => {
    const { session, socket, pcs } = await withBob();
    socket.push({
      type: "joined",
      id: "p0",
      nick: "Alice",
      room: "ABC234",
      peers: [{ id: "p0", nick: "Alice", pid: "alice" }],
    });
    await flush();
    const before = socket.sent.length;
    pcs[0]!.onicecandidate?.({ candidate: { toJSON: () => ({ candidate: "x" }) } } as unknown as RTCPeerConnectionIceEvent);
    expect(socket.sent.length).toBe(before);
    await session.leave();
  });

  it("finds the owner by profile id", async () => {
    const { session, socket } = await withBob();
    socket.push({ type: "room", owner: "p1", locked: false, passcode: false, name: null, members: [], removed: [] });
    expect(session.roomState.owner).toBe("adam");
    expect(session.isOwner).toBe(false);
    socket.push({ type: "room", owner: "p2", locked: false, passcode: false, name: null, members: [], removed: [] });
    expect(session.isOwner).toBe(true);
    await session.leave();
  });
});

describe("LanChatSession rejoin PIN", () => {
  it("sends the chosen PIN with the join", async () => {
    const sockets: FakeSocket[] = [];
    const signaling = new SignalingClient(() => {
      const socket = new FakeSocket();
      sockets.push(socket);
      queueMicrotask(() => socket.open());
      return socket;
    });
    const session = new LanChatSession({ profile: alice, storage: new MemoryChatStorage(), signaling });
    await session.join("wss://x", "ABC234", "Alice", undefined, undefined, false, { newPin: "482913" });
    await Promise.resolve();
    expect(sockets[0]!.sent[0]).toMatchObject({ type: "join", newPin: "482913" });
    await session.leave();
  });

  it("goes back to the join screen, naming the room, when the server wants a PIN", async () => {
    const { session, socket } = await joinedSession();
    socket.push({ type: "error", code: "pin-reset", message: "the admin reset your name" });
    await flush();
    expect(session.self).toBeNull();
    expect(session.phase).toBe("idle");
    expect(session.error).toEqual({ code: "pin-reset", message: "the admin reset your name", room: "ABC234" });
  });
});
