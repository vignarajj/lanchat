// Phase 1: signaling client state machine tests.
// The client is framework-free with an injected socket factory, so the
// reconnect window, fatal-error handling and takeover flow run in plain node.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHALLENGE_WAIT_MS,
  PROTOCOL_VERSION,
  RECONNECT_WINDOW_MS,
  SignalingClient,
  defaultSignalingUrl,
  newRoomCode,
} from "./signaling.ts";
import { codeAlphabet, joinProofText, validRoomCode } from "@protocol";

class FakeSocket {
  sent: unknown[] = [];
  handlers = new Map<string, (ev: unknown) => void>();
  readyState = 0;
  closed = false;

  constructor(private readonly hooks: {
    onopen?: (socket: FakeSocket) => void;
    onclose?: (socket: FakeSocket, code: number) => void;
    onmessage?: { code: string; message?: string; type?: string }[];
    failOpen?: boolean;
  } = {}) {}

  addEventListener(name: string, fn: (ev: never) => void): void {
    this.handlers.set(name, fn as (ev: unknown) => void);
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  close(): void {
    this.closed = true;
    this.handlers.get("close")?.({ code: 1000 });
  }
  /** Test driver: open the fake socket and let the client react. */
  open(): void {
    if (this.hooks.failOpen) {
      this.handlers.get("error")?.({});
      this.handlers.get("close")?.({ code: 1006 });
      return;
    }
    this.readyState = 1;
    this.handlers.get("open")?.({});
  }
  /** Test driver: server pushes a frame. */
  push(msg: unknown): void {
    this.handlers.get("message")?.({ data: JSON.stringify(msg) });
  }
  /** Test driver: simulate transport drop. */
  drop(code = 1006): void {
    this.handlers.get("error")?.({});
    this.handlers.get("close")?.({ code });
  }
}

function makeClient(hooks: ConstructorParameters<typeof FakeSocket>[0] = {}) {
  const sockets: FakeSocket[] = [];
  const client = new SignalingClient(
    (/* url */) => {
      const s = new FakeSocket(hooks);
      sockets.push(s);
      queueMicrotask(() => s.open());
      return s;
    },
    {},
    undefined,
    { reconnectWindowMs: 150 },
  );
  return { client, sockets };
}

describe("SignalingClient", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts idle until a join is attempted", () => {
    const { client, sockets } = makeClient();
    expect(client.getState().state).toBe("idle");
    expect(sockets.length).toBe(0);
  });

  it("returns to idle on a deliberate stop of a live session", () => {
    const { client, sockets } = makeClient();
    const states: string[] = [];
    client.onState = (s) => states.push(s);
    client.connect("wss://x", "ABC234", "op1");
    sockets[0]!.push({ type: "joined", id: "p1", nick: "op1", room: "ABC234", peers: [] });
    client.stop();
    expect(client.getState().state).toBe("idle");
    expect(states.at(-1)).toBe("idle");
  });

  it("marks a taken-over session dead, not idle", () => {
    const { client, sockets } = makeClient();
    client.connect("wss://x", "ABC234", "op1");
    sockets[0]!.push({ type: "joined", id: "p1", nick: "op1", room: "ABC234", peers: [] });
    sockets[0]!.push({ type: "session-taken", message: "another tab joined with your nick" });
    expect(client.getState().state).toBe("dead");
  });

  it("sends a pv-stamped join once the socket opens", async () => {
    const { client, sockets } = makeClient();
    client.connect("wss://x", "ABC234", "op1");
    expect(client.getState().state).toBe("connecting");
    await vi.advanceTimersByTimeAsync(0); // flush queued socket open
    const join = sockets[0]!.sent[0] as { type: string; pv: number };
    expect(join).toEqual({ type: "join", room: "ABC234", nick: "op1", pv: PROTOCOL_VERSION });
  });

  it("tracks server-relative time from joined", () => {
    const { client, sockets } = makeClient();
    const serverTime = Date.now() + 5_000;
    client.connect("wss://x", "ABC234", "op1");
    sockets[0]!.push({ type: "joined", id: "p1", nick: "op1", room: "ABC234", peers: [], serverTime });
    expect(client.serverNow()).toBeGreaterThan(Date.now() + 4_000);
  });

  it("includes the persistent profile id in join when provided", async () => {
    const { client, sockets } = makeClient();
    client.connect("wss://x", "ABC234", "op1", "profile-1");
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets[0]!.sent[0]).toEqual({
      type: "join",
      room: "ABC234",
      nick: "op1",
      pv: PROTOCOL_VERSION,
      pid: "profile-1",
    });
  });

  it("goes online on joined and resets attempts", () => {
    const { client, sockets } = makeClient();
    const states: string[] = [];
    client.onState = (s) => states.push(s);
    client.connect("wss://x", "ABC234", "op1");
    sockets[0]!.push({ type: "joined", id: "p1", nick: "op1", room: "ABC234", peers: [] });
    expect(client.getState().state).toBe("online");
    expect(states).toContain("online");
  });

  it("reconnects with exponential backoff inside the window, then dies", async () => {
    vi.useRealTimers();
    const { client, sockets } = makeClient({ failOpen: true });
    client.connect(`wss://x`, "ABC234", "op1");
    // attempt 1 opened+failed in microtask; now poll for reconnect attempts.
    const started = Date.now();
    while (client.getState().state !== "dead" && Date.now() - started < 2000) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(sockets.length).toBe(2); // second connect attempt succeeded in dying
    expect(client.getState().state).toBe("dead");
  }, 4000);

  it("stops reconnecting on fatal room errors", async () => {
    vi.useFakeTimers();
    const { client, sockets } = makeClient();
    const errors: string[] = [];
    client.onError = (code) => errors.push(code);
    client.connect("wss://x", "ABC234", "op1");
    sockets[0]!.push({ type: "error", code: "room-full", message: "room already has 5 peers" });
    expect(errors).toContain("room-full");
    await vi.advanceTimersByTimeAsync(RECONNECT_WINDOW_MS + 10);
    expect(sockets.length).toBe(1); // no new attempts
    // Never went online; the join form is idle again, not stuck "connecting".
    expect(client.getState().state).toBe("idle");
  });

  it("treats session-taken as fatal and reports it", () => {
    const { client, sockets } = makeClient();
    const taken: string[] = [];
    client.onTaken = (m) => taken.push(m);
    client.connect("wss://x", "ABC234", "op1");
    sockets[0]!.push({ type: "session-taken", message: "another tab joined with your nick" });
    expect(taken).toEqual(["another tab joined with your nick"]);
    expect(sockets[0]!.closed).toBe(true);
  });

  it("routes roster and relay frames to their events", () => {
    const { client, sockets } = makeClient();
    const peers: string[][] = [];
    let relayFrom = "";
    client.onPeers = (p) => peers.push(p.peers.map((x) => x.nick));
    client.onRelay = (msg) => {
      relayFrom = `${msg.from.id}:${msg.from.nick}:${msg.kind}`;
    };
    client.connect("wss://x", "ABC234", "op1");
    sockets[0]!.push({ type: "peers", peers: [{ id: "p2", nick: "op2" }] });
    sockets[0]!.push({ type: "relay", from: { id: "p2", nick: "op2" }, kind: "sdp", payload: {} });
    expect(peers).toEqual([["op2"]]);
    expect(relayFrom).toBe("p2:op2:sdp");
  });

  it("sends the passcode with every join and keeps it for retries", async () => {
    const { client, sockets } = makeClient();
    client.connect("wss://x", "ABC234", "op1", "profile-1", "open-sesame");
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets[0]!.sent[0]).toMatchObject({ type: "join", pid: "profile-1", passcode: "open-sesame" });
    client.stop();
    client.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets[1]!.sent[0]).toMatchObject({ passcode: "open-sesame" });
  });

  it("stops on room-control join refusals and reports each one", async () => {
    for (const code of ["room-locked", "passcode-required", "passcode-wrong", "passcode-locked-out", "removed"]) {
      const { client, sockets } = makeClient();
      const errors: string[] = [];
      client.onError = (c) => errors.push(c);
      client.connect("wss://x", "ABC234", "op1");
      sockets[0]!.push({ type: "error", code, message: code });
      await vi.advanceTimersByTimeAsync(RECONNECT_WINDOW_MS + 10);
      expect(errors).toEqual([code]);
      expect(sockets).toHaveLength(1);
      expect(client.getState().state).toBe("idle");
    }
  });

  it("keeps the session on a refused control request", () => {
    const { client, sockets } = makeClient();
    const errors: string[] = [];
    client.onError = (c) => errors.push(c);
    client.connect("wss://x", "ABC234", "op1");
    sockets[0]!.push({ type: "joined", id: "p1", nick: "op1", room: "ABC234", peers: [] });
    sockets[0]!.push({ type: "error", code: "not-owner", message: "only the room owner can do that" });
    expect(errors).toEqual(["not-owner"]);
    expect(client.getState().state).toBe("online");
    expect(sockets[0]!.closed).toBe(false);
  });

  // 0.6: a newer server adds fields to the room state and sends other message
  // types. This client (the 0.5 behaviour) must carry on, not error or drop.
  it("tolerates the 0.6 server additions: extra room-state fields and unknown message types", async () => {
    const { client, sockets } = makeClient();
    const states: unknown[] = [];
    const errors: string[] = [];
    client.onRoom = (msg) => states.push(msg);
    client.onError = (c) => errors.push(c);
    client.connect("wss://x", "ABC234", "op1");
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.push({ type: "joined", id: "p1", nick: "op1", room: "ABC234", peers: [] });
    sockets[0]!.push({ type: "rooms", rooms: [{ id: "x", name: "Lounge", count: 1, capacity: 5, state: "open" }] });
    sockets[0]!.push({ type: "room", owner: "p1", locked: false, passcode: false, name: "Lounge", visible: true });
    expect(errors).toEqual([]);
    expect(states).toEqual([{ type: "room", owner: "p1", locked: false, passcode: false, name: "Lounge", visible: true }]);
    expect(client.getState().state).toBe("online");
    expect(sockets[0]!.closed).toBe(false);
  });

  it("sends the listing controls and answers to requests", async () => {
    const { client, sockets } = makeClient();
    client.connect("wss://x", "ABC234", "op1");
    await vi.advanceTimersByTimeAsync(0);
    client.setRoomName("Lounge");
    client.setRoomName(null);
    client.setRoomVisible(true);
    client.decideRequest("r1", true);
    client.decideRequest("r2", false);
    expect(sockets[0]!.sent.slice(1)).toEqual([
      { type: "room-name", name: "Lounge" },
      { type: "room-name", name: null },
      { type: "room-visible", visible: true },
      { type: "request-decide", id: "r1", approve: true },
      { type: "request-decide", id: "r2", approve: false },
    ]);
  });

  it("passes on join requests and their outcomes, validated and cleaned", async () => {
    const { client, sockets } = makeClient();
    const asked: unknown[] = [];
    const resolved: unknown[] = [];
    client.onJoinRequest = (r) => asked.push(r);
    client.onJoinRequestResolved = (r) => resolved.push(r);
    client.connect("wss://x", "ABC234", "op1");
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.push({ type: "joined", id: "p1", nick: "op1", room: "ABC234", peers: [] });
    sockets[0]!.push({ type: "join-request", id: "r1", nick: "zed" });
    sockets[0]!.push({ type: "join-request", id: "", nick: "bad" });
    sockets[0]!.push({ type: "join-request", id: "r2" });
    sockets[0]!.push({ type: "join-request-resolved", id: "r1", outcome: "approved", by: "bob" });
    sockets[0]!.push({ type: "join-request-resolved", id: "r1", outcome: "nonsense" });
    expect(asked).toEqual([{ id: "r1", nick: "zed" }]);
    expect(resolved).toEqual([{ id: "r1", outcome: "approved", by: "bob" }]);
    expect(client.getState().state).toBe("online");
  });

  it("sends an approval token with the first join only", async () => {
    const { client, sockets } = makeClient();
    client.connect("wss://x", "ABC234", "op1", "pid1", undefined, "tok123");
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets[0]!.sent[0]).toMatchObject({ type: "join", room: "ABC234", admit: "tok123" });
    sockets[0]!.push({ type: "joined", id: "p1", nick: "op1", room: "ABC234", peers: [] });
    sockets[0]!.drop();
    await vi.advanceTimersByTimeAsync(600);
    const rejoin = sockets[1]!.sent[0] as Record<string, unknown>;
    expect(rejoin["type"]).toBe("join");
    expect(rejoin).not.toHaveProperty("admit");
  });

  it("does not send an admit field when there is no token", async () => {
    const { client, sockets } = makeClient();
    client.connect("wss://x", "ABC234", "op1");
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets[0]!.sent[0]).not.toHaveProperty("admit");
  });

  it("routes room state and sends the owner's control messages", async () => {
    const { client, sockets } = makeClient();
    const states: unknown[] = [];
    client.onRoom = (msg) => states.push(msg);
    client.connect("wss://x", "ABC234", "op1");
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.push({ type: "room", owner: "p1", locked: true, passcode: false });
    expect(states).toEqual([{ type: "room", owner: "p1", locked: true, passcode: false }]);
    client.setRoomLocked(false);
    client.setRoomPasscode("abcd");
    client.setRoomPasscode(null);
    client.removeFromRoom("p2");
    expect(sockets[0]!.sent.slice(1)).toEqual([
      { type: "room-lock", locked: false },
      { type: "room-passcode", passcode: "abcd" },
      { type: "room-passcode", passcode: null },
      { type: "room-remove", peer: "p2" },
    ]);
  });

  it("manual retry re-arms a dead client", () => {
    const { client, sockets } = makeClient({ failOpen: true });
    client.connect("wss://x", "ABC234", "op1");
    client.retry();
    expect(client.getState().state).toBe("connecting");
    expect(sockets.some((s) => s !== undefined)).toBe(true);
  });

  // Seen on a phone: back from the file picker, the retry timer and the "shown again" nudge each
  // opened a connection, and the server told the first one that another tab had joined.
  it("ignores a connection it has already replaced, even if the server says it was taken over", async () => {
    const { client, sockets } = makeClient();
    const taken: string[] = [];
    client.onTaken = (m) => taken.push(m);
    client.connect("wss://x", "ABC234", "op1", "pid1");
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.push({ type: "joined", id: "p1", nick: "op1", room: "ABC234", peers: [] });
    sockets[0]!.drop();
    await vi.advanceTimersByTimeAsync(600); // the retry timer opens the second connection
    client.nudge(); // the page is shown again before the server has answered
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets).toHaveLength(3);
    expect(sockets[1]!.closed).toBe(true);

    sockets[1]!.push({ type: "session-taken", message: "another tab joined with your nick" });
    sockets[2]!.push({ type: "joined", id: "p3", nick: "op1", room: "ABC234", peers: [] });
    expect(taken).toEqual([]);
    expect(client.getState().state).toBe("online");
    expect(sockets[2]!.closed).toBe(false);

    sockets[1]!.drop(4002); // its close arriving late starts no further attempt
    await vi.advanceTimersByTimeAsync(RECONNECT_WINDOW_MS);
    expect(sockets).toHaveLength(3);
    expect(client.getState().state).toBe("online");
  });

  it("stop() cancels pending reconnects", async () => {
    vi.useFakeTimers();
    const { client, sockets } = makeClient();
    client.connect("wss://x", "ABC234", "op1");
    sockets[0]!.drop();
    expect(client.getState().state).toBe("reconnecting");
    client.stop();
    await vi.advanceTimersByTimeAsync(RECONNECT_WINDOW_MS + 10);
    expect(sockets.length).toBe(1);
    expect(client.getState().state).toBe("dead");
  });
});

describe("defaultSignalingUrl", () => {
  it("uses the page origin (including a custom port) for the bundled app", () => {
    expect(defaultSignalingUrl({ hostname: "10.0.0.5", host: "10.0.0.5:8543" }, false)).toBe("wss://10.0.0.5:8543");
    expect(defaultSignalingUrl({ hostname: "chat.lan", host: "chat.lan" }, false)).toBe("wss://chat.lan");
  });

  it("points the Vite dev server at the separate signaling port", () => {
    expect(defaultSignalingUrl({ hostname: "10.0.0.5", host: "10.0.0.5:5174" }, true)).toBe("wss://10.0.0.5:8443");
  });

  it("falls back to localhost without a location", () => {
    expect(defaultSignalingUrl(null, false)).toBe("wss://localhost:8443");
  });
});

describe("newRoomCode", () => {
  it("produces valid codes from the unambiguous alphabet", () => {
    for (let i = 0; i < 200; i++) {
      const code = newRoomCode();
      expect(validRoomCode(code)).toBe(true);
      for (const ch of code) expect(codeAlphabet()).toContain(ch);
    }
  });

  it("rejects biased bytes instead of folding them", () => {
    // 248..255 would bias the first letters; they must be skipped.
    let call = 0;
    const code = newRoomCode((bytes) => {
      bytes.fill(call++ === 0 ? 255 : 0);
      return bytes;
    });
    expect(code).toBe(codeAlphabet()[0]!.repeat(6));
  });
});

describe("SignalingClient with a device key", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function proving() {
    const { client, sockets } = makeClient();
    const signed: string[] = [];
    client.prove = async (text) => {
      signed.push(text);
      return { key: "KEY", signature: `SIG${signed.length}` };
    };
    return { client, sockets, signed };
  }
  const connect = (client: SignalingClient, pins?: { pin?: string; newPin?: string }) =>
    client.connect("wss://x", "ABC234", "op1", "profile-1", undefined, undefined, false, undefined, pins);

  it("waits for the challenge and signs it with the room and profile id", async () => {
    const { client, sockets, signed } = proving();
    connect(client);
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets[0]!.sent).toEqual([]);
    sockets[0]!.push({ type: "challenge", challenge: "c1" });
    await vi.advanceTimersByTimeAsync(0);
    expect(signed).toEqual([joinProofText("join", "c1", "ABC234", "profile-1")]);
    expect(sockets[0]!.sent).toEqual([
      { type: "join", room: "ABC234", nick: "op1", pv: PROTOCOL_VERSION, pid: "profile-1", key: "KEY", signature: "SIG1" },
    ]);
    await vi.advanceTimersByTimeAsync(CHALLENGE_WAIT_MS);
    expect(sockets[0]!.sent).toHaveLength(1);
  });

  it("joins without a proof when an older server sends no challenge, so it can be refused by name", async () => {
    const { client, sockets } = proving();
    connect(client);
    await vi.advanceTimersByTimeAsync(CHALLENGE_WAIT_MS);
    expect(sockets[0]!.sent).toHaveLength(1);
    expect(sockets[0]!.sent[0]).not.toHaveProperty("signature");
  });

  it("sends a PIN again if the connection drops before the answer, and never once in", async () => {
    const { client, sockets } = proving();
    connect(client, { pin: "123456" });
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.push({ type: "challenge", challenge: "c1" });
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.drop();
    await vi.advanceTimersByTimeAsync(600);
    sockets[1]!.push({ type: "challenge", challenge: "c2" });
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets[1]!.sent[0]).toMatchObject({ pin: "123456", signature: "SIG2" });
    sockets[1]!.push({ type: "joined", id: "p1", nick: "op1", room: "ABC234", peers: [] });
    sockets[1]!.drop();
    await vi.advanceTimersByTimeAsync(600);
    sockets[2]!.push({ type: "challenge", challenge: "c3" });
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets[2]!.sent[0]).not.toHaveProperty("pin");
    client.stop();
  });

  it("stops on a refused PIN and does not send it again by itself", async () => {
    const { client, sockets } = proving();
    const errors: string[] = [];
    client.onError = (code) => errors.push(code);
    connect(client, { newPin: "123456" });
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.push({ type: "challenge", challenge: "c1" });
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.push({ type: "error", code: "pin-required", message: "enter the PIN" });
    expect(errors).toEqual(["pin-required"]);
    client.retry();
    await vi.advanceTimersByTimeAsync(0);
    sockets[1]!.push({ type: "challenge", challenge: "c2" });
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets[1]!.sent[0]).not.toHaveProperty("newPin");
    client.stop();
  });

  it("asks to change the PIN and hands back the answer", async () => {
    const { client, sockets } = makeClient();
    await expect(client.changePin("111111", "222222")).resolves.toBe("offline");
    connect(client);
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.push({ type: "joined", id: "p1", nick: "op1", room: "ABC234", peers: [] });
    const changed = client.changePin("111111", "222222");
    expect(sockets[0]!.sent.at(-1)).toEqual({ type: "pin-change", pin: "111111", newPin: "222222" });
    sockets[0]!.push({ type: "pin-changed", result: "pin-wrong" });
    await expect(changed).resolves.toBe("pin-wrong");
    const lost = client.changePin("111111", "222222");
    sockets[0]!.drop();
    await expect(lost).resolves.toBe("offline");
    client.stop();
  });
});
