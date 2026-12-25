// Join requests (0.6 phase B): someone who has not joined asks a listed room's
// members to let them in. Any member can answer and the first answer wins.
// Approval hands out a short single-use token that stands in for the passcode.

import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { challengeOf, signed } from "./browser.ts";
import { RoomStore } from "../src/rooms.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import {
  ADMIT_TTL_MS,
  DENY_COOLDOWN_MS,
  MAX_PENDING_PER_ROOM,
  PROTOCOL_VERSION,
  REQUESTS_PER_ADDRESS,
  REQUEST_TTL_MS,
  REQUEST_WINDOW_MS,
  ROOM_MAX_PEERS,
  parseClientMessage,
} from "../src/protocol.ts";

const ROOM = "ABC123";

function clockStore() {
  let t = 1_000;
  const store = new RoomStore(() => t);
  return { store, advance: (ms: number) => { t += ms; } };
}

/** A listed room with alice (owner) and bob (member). */
function listedRoom() {
  const env = clockStore();
  env.store.join(ROOM, "p1", "alice", "pidA");
  env.store.join(ROOM, "p2", "bob", "pidB");
  env.store.setVisible("p1", true);
  const listing = env.store.listing()[0]!.id;
  return { ...env, listing };
}

let seq = 0;
/** Ask as a fresh person from a fresh address, so only the thing under test limits it. */
function ask(store: RoomStore, listing: string, nick = `guest${++seq}`, requesterId = `r${seq}`, address = `10.0.0.${seq}`) {
  return store.requestJoin(listing, requesterId, nick, `pid-${nick}`, address);
}

describe("parsing", () => {
  it("accepts request-join, request-cancel, request-decide and a join with an admit token", () => {
    expect(parseClientMessage({ type: "request-join", listing: "abc", nick: " Zed ", pid: "p" })).toEqual({
      type: "request-join",
      listing: "abc",
      nick: "Zed",
      pid: "p",
    });
    expect(parseClientMessage({ type: "request-join", listing: "abc", nick: "Zed" })).toEqual({
      type: "request-join",
      listing: "abc",
      nick: "Zed",
    });
    expect(parseClientMessage({ type: "request-cancel" })).toEqual({ type: "request-cancel" });
    expect(parseClientMessage({ type: "request-decide", id: "x", approve: false })).toEqual({
      type: "request-decide",
      id: "x",
      approve: false,
    });
    expect(parseClientMessage({ type: "join", room: ROOM, nick: "n", pv: 1, admit: "tok" })).toMatchObject({ admit: "tok" });
  });

  it("rejects malformed ones", () => {
    expect(parseClientMessage({ type: "request-join", nick: "Zed" })).toBeNull();
    expect(parseClientMessage({ type: "request-join", listing: "", nick: "Zed" })).toBeNull();
    expect(parseClientMessage({ type: "request-join", listing: "a".repeat(65), nick: "Zed" })).toBeNull();
    expect(parseClientMessage({ type: "request-join", listing: "abc", nick: "" })).toBeNull();
    expect(parseClientMessage({ type: "request-join", listing: "abc", nick: "Zed", pid: "" })).toBeNull();
    expect(parseClientMessage({ type: "request-decide", id: "x", approve: "yes" })).toBeNull();
    expect(parseClientMessage({ type: "request-decide", approve: true })).toBeNull();
    expect(parseClientMessage({ type: "join", room: ROOM, nick: "n", pv: 1, admit: "" })).toBeNull();
    expect(parseClientMessage({ type: "join", room: ROOM, nick: "n", pv: 1, admit: 5 })).toBeNull();
  });
});

describe("asking to join", () => {
  it("opens a request in a listed room and shows it to late members", () => {
    const { store, listing } = listedRoom();
    const asked = ask(store, listing, "zed", "r-zed");
    expect(asked.ok).toBe(true);
    if (!asked.ok) return;
    expect(asked.request).toMatchObject({ code: ROOM, nick: "zed", requesterId: "r-zed" });
    expect(store.pendingFor(ROOM).map((r) => r.nick)).toEqual(["zed"]);
  });

  it("refuses an unknown or unlisted room the same way, so ids cannot be probed", () => {
    const { store, listing } = listedRoom();
    expect(ask(store, "nope")).toMatchObject({ ok: false, code: "request-unavailable" });
    store.setVisible("p1", false);
    expect(ask(store, listing)).toMatchObject({ ok: false, code: "request-unavailable" });
  });

  it("cannot be used with the room code", () => {
    const { store } = listedRoom();
    expect(ask(store, ROOM)).toMatchObject({ ok: false, code: "request-unavailable" });
  });

  it("refuses a locked room, a full room, a removed profile and someone already inside", () => {
    const { store, listing } = listedRoom();
    expect(store.requestJoin(listing, "r1", "bob", "pidB", "10.1.1.1")).toMatchObject({ ok: false, code: "already-member" });
    store.setLocked("p1", true);
    expect(ask(store, listing)).toMatchObject({ ok: false, code: "room-locked" });
    store.setLocked("p1", false);
    for (let i = 3; i <= ROOM_MAX_PEERS; i++) store.join(ROOM, `p${i}`, `m${i}`, `pid${i}`);
    expect(ask(store, listing)).toMatchObject({ ok: false, code: "room-full" });
    store.removePeer("p1", "p5");
    expect(store.requestJoin(listing, "r9", "m5", "pid5", "10.9.9.9")).toMatchObject({ ok: false, code: "removed" });
  });

  it("refuses a name someone in the room already uses, whatever its case, but not a name used only by someone who left", () => {
    const { store, listing } = listedRoom();
    expect(store.requestJoin(listing, "r1", "alice", "pid-other", "10.8.0.1")).toMatchObject({ ok: false, code: "nick-taken" });
    expect(store.requestJoin(listing, "r2", "BOB", "pid-other2", "10.8.0.2")).toMatchObject({ ok: false, code: "nick-taken" });
    expect(store.pendingFor(ROOM)).toEqual([]);
    store.remove("p2"); // bob leaves: his name is free again
    expect(store.requestJoin(listing, "r3", "bob", "pid-other3", "10.8.0.3").ok).toBe(true);
  });

  it("allows one open request per socket and per profile and room", () => {
    const { store, listing } = listedRoom();
    expect(store.requestJoin(listing, "r1", "zed", "pidZ", "10.2.0.1").ok).toBe(true);
    expect(store.requestJoin(listing, "r1", "yan", "pidY", "10.2.0.2")).toMatchObject({ ok: false, code: "request-pending" });
    expect(store.requestJoin(listing, "r2", "zed", "pidZ", "10.2.0.3")).toMatchObject({ ok: false, code: "request-pending" });
    expect(store.requestJoin(listing, "r3", "yan", "pidY", "10.2.0.4").ok).toBe(true);
  });

  it("caps the open requests one room holds", () => {
    const { store, listing } = listedRoom();
    for (let i = 0; i < MAX_PENDING_PER_ROOM; i++) expect(ask(store, listing).ok).toBe(true);
    expect(ask(store, listing)).toMatchObject({ ok: false, code: "request-limit" });
  });

  it("limits requests per address, counting refused ones, and lets them through after the window", () => {
    const { store, advance, listing } = listedRoom();
    for (let i = 0; i < REQUESTS_PER_ADDRESS; i++) {
      expect(store.requestJoin("nope", `r${i}`, `g${i}`, `pid${i}`, "10.3.0.1")).toMatchObject({ code: "request-unavailable" });
    }
    expect(store.requestJoin(listing, "rx", "gx", "pidx", "10.3.0.1")).toMatchObject({ ok: false, code: "request-rate" });
    expect(store.requestJoin(listing, "ry", "gy", "pidy", "10.3.0.2").ok).toBe(true); // another address is unaffected
    advance(REQUEST_WINDOW_MS);
    expect(store.requestJoin(listing, "rx", "gx", "pidx", "10.3.0.1").ok).toBe(true);
  });
});

describe("answering", () => {
  it("lets any member approve, and gives the requester a token for the room", () => {
    const { store, listing } = listedRoom();
    const asked = ask(store, listing, "zed");
    if (!asked.ok) throw new Error("setup");
    // bob is a plain member, not the owner.
    const decided = store.decide("p2", asked.request.id, true);
    expect(decided).toMatchObject({ ok: true, outcome: "approved" });
    if (!decided.ok) return;
    expect(decided.token).toMatch(/^[0-9a-f]{32}$/);
    expect(decided.room.code).toBe(ROOM);
    expect(store.pendingFor(ROOM)).toEqual([]);
  });

  it("makes the first answer win", () => {
    const { store, listing } = listedRoom();
    const asked = ask(store, listing);
    if (!asked.ok) throw new Error("setup");
    expect(store.decide("p2", asked.request.id, false)).toMatchObject({ ok: true, outcome: "denied" });
    expect(store.decide("p1", asked.request.id, true)).toMatchObject({ ok: false, code: "request-gone" });
  });

  it("refuses an answer from someone outside the room, or about another room's request", () => {
    const { store, listing } = listedRoom();
    store.join("OTHER1", "p9", "carol", "pidC");
    const asked = ask(store, listing);
    if (!asked.ok) throw new Error("setup");
    expect(store.decide("nobody", asked.request.id, true)).toMatchObject({ ok: false, code: "not-in-room" });
    expect(store.decide("p9", asked.request.id, true)).toMatchObject({ ok: false, code: "request-gone" });
    expect(store.pendingFor(ROOM)).toHaveLength(1);
  });

  it("keeps a denied profile out for the cooldown, then lets it ask again", () => {
    const { store, advance, listing } = listedRoom();
    const first = store.requestJoin(listing, "r1", "zed", "pidZ", "10.4.0.1");
    if (!first.ok) throw new Error("setup");
    store.decide("p2", first.request.id, false);
    expect(store.requestJoin(listing, "r2", "zed", "pidZ", "10.4.0.2")).toMatchObject({ ok: false, code: "request-cooldown" });
    expect(store.requestJoin(listing, "r3", "other", "pidO", "10.4.0.3").ok).toBe(true); // someone else is fine
    advance(DENY_COOLDOWN_MS);
    expect(store.requestJoin(listing, "r4", "zed", "pidZ", "10.4.0.4").ok).toBe(true);
  });

  it("ends an approval as closed when the room locked or filled meanwhile, with no token", () => {
    const a = listedRoom();
    const lockedAsk = ask(a.store, a.listing);
    if (!lockedAsk.ok) throw new Error("setup");
    a.store.setLocked("p1", true);
    expect(a.store.decide("p2", lockedAsk.request.id, true)).toMatchObject({ ok: true, outcome: "closed" });

    const b = listedRoom();
    const fullAsk = ask(b.store, b.listing);
    if (!fullAsk.ok) throw new Error("setup");
    for (let i = 3; i <= ROOM_MAX_PEERS; i++) b.store.join(ROOM, `p${i}`, `m${i}`, `pid${i}`);
    const decided = b.store.decide("p2", fullAsk.request.id, true);
    expect(decided).toMatchObject({ ok: true, outcome: "closed" });
    expect((decided as { token?: string }).token).toBeUndefined();
  });

  it("does not put a cooldown on a request that closed or was withdrawn", () => {
    const { store, listing } = listedRoom();
    const first = store.requestJoin(listing, "r1", "zed", "pidZ", "10.5.0.1");
    if (!first.ok) throw new Error("setup");
    expect(store.cancelRequest("r1")?.request.id).toBe(first.request.id);
    expect(store.cancelRequest("r1")).toBeNull();
    expect(store.requestJoin(listing, "r2", "zed", "pidZ", "10.5.0.2").ok).toBe(true);
  });
});

describe("admission token", () => {
  function approved(passcode?: string) {
    const env = listedRoom();
    if (passcode) env.store.setPasscode("p1", passcode);
    const asked = env.store.requestJoin(env.listing, "r1", "zed", "pidZ", "10.6.0.1");
    if (!asked.ok) throw new Error("setup");
    const decided = env.store.decide("p2", asked.request.id, true);
    if (!decided.ok || !decided.token) throw new Error("setup");
    return { ...env, token: decided.token };
  }

  it("replaces the passcode for the approved profile", () => {
    const { store, token } = approved("letmein");
    expect(store.join(ROOM, "p3", "zed", "pidZ", {})).toMatchObject({ ok: false, code: "passcode-required" });
    expect(store.join(ROOM, "p3", "zed", "pidZ", { admit: token }).ok).toBe(true);
  });

  it("is single use, and the profile is a member afterwards", () => {
    const { store, token } = approved("letmein");
    expect(store.join(ROOM, "p3", "zed", "pidZ", { admit: token }).ok).toBe(true);
    expect(store.roomOf(ROOM)!.admitted.size).toBe(0);
    store.remove("p3");
    // Members may come back anyway (existing rule); a different profile cannot reuse the token.
    expect(store.join(ROOM, "p4", "mallory", "pidM", { admit: token })).toMatchObject({ code: "passcode-required" });
  });

  it("is tied to the profile it was issued to", () => {
    const { store, token } = approved("letmein");
    expect(store.join(ROOM, "p3", "mallory", "pidM", { admit: token })).toMatchObject({ ok: false, code: "passcode-required" });
    expect(store.join(ROOM, "p3", "zed", "pidZ", { admit: `${token}0` })).toMatchObject({ ok: false, code: "passcode-required" });
    expect(store.join(ROOM, "p3", "zed", "pidZ", { admit: token.replace(/./, "x") })).toMatchObject({ ok: false });
  });

  it("expires", () => {
    const { store, advance, token } = approved("letmein");
    advance(ADMIT_TTL_MS);
    expect(store.join(ROOM, "p3", "zed", "pidZ", { admit: token })).toMatchObject({ ok: false, code: "passcode-required" });
  });

  it("does not open a locked or full room, and survives a full room until it expires", () => {
    const a = approved("letmein");
    a.store.setLocked("p1", true);
    expect(a.store.join(ROOM, "p3", "zed", "pidZ", { admit: a.token })).toMatchObject({ ok: false, code: "room-locked" });

    const b = approved("letmein");
    for (let i = 3; i <= ROOM_MAX_PEERS; i++) b.store.join(ROOM, `q${i}`, `m${i}`, `pid${i}`, { passcode: "letmein" });
    expect(b.store.join(ROOM, "p9", "zed", "pidZ", { admit: b.token })).toMatchObject({ ok: false, code: "room-full" });
    b.store.removePeer("p1", "q5");
    expect(b.store.join(ROOM, "p9", "zed", "pidZ", { admit: b.token }).ok).toBe(true);
  });

  it("keeps the room's removed list in force", () => {
    const { store, token } = approved();
    store.join(ROOM, "p3", "zed", "pidZ", { admit: token });
    store.removePeer("p1", "p3");
    expect(store.join(ROOM, "p4", "zed", "pidZ", { admit: token })).toMatchObject({ ok: false, code: "removed" });
  });
});

describe("ending requests", () => {
  it("expires a request after its lifetime and reports it", () => {
    const { store, advance, listing } = listedRoom();
    ask(store, listing, "zed", "r-zed");
    advance(REQUEST_TTL_MS - 1);
    expect(store.expireRequests()).toEqual([]);
    advance(1);
    const ended = store.expireRequests();
    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatchObject({ outcome: "expired", request: { nick: "zed" } });
    expect(store.pendingFor(ROOM)).toEqual([]);
  });

  it("closes requests when the room is gone", () => {
    const { store, advance, listing } = listedRoom();
    ask(store, listing, "zed");
    store.remove("p1");
    store.remove("p2");
    advance(100);
    store.sweep();
    // Closed at once, even while the room's settings are still being held.
    expect(store.expireRequests()).toMatchObject([{ outcome: "closed" }]);
  });

  it("forgets expired tokens, cooldowns and rate entries", () => {
    const { store, advance, listing } = listedRoom();
    const asked = store.requestJoin(listing, "r1", "zed", "pidZ", "10.7.0.1");
    if (!asked.ok) throw new Error("setup");
    store.decide("p2", asked.request.id, true);
    const second = store.requestJoin(listing, "r2", "yan", "pidY", "10.7.0.2");
    if (!second.ok) throw new Error("setup");
    store.decide("p2", second.request.id, false);
    advance(DENY_COOLDOWN_MS + 1);
    store.expireRequests();
    expect(store.roomOf(ROOM)!.admitted.size).toBe(0);
    expect(store.requestJoin(listing, "r3", "yan", "pidY", "10.7.0.2").ok).toBe(true);
  });
});

// ---- over the wire -------------------------------------------------------

let scratch: string;
let on: RunningServer;
let off: RunningServer;
let strict: RunningServer;

interface Peer {
  ws: WebSocket;
  inbox: Record<string, unknown>[];
  send: (msg: unknown) => void;
  next: <T = Record<string, unknown>>(type: string, ms?: number) => Promise<T>;
  none: (type: string, ms: number) => Promise<void>;
  closed: () => Promise<number>;
  close: () => Promise<void>;
}

function connect(server: RunningServer): Promise<Peer> {
  const ws = new WebSocket(`wss://127.0.0.1:${server.port}`, { rejectUnauthorized: false });
  const inbox: Record<string, unknown>[] = [];
  const waiters: { type: string; resolve: (m: Record<string, unknown>) => void }[] = [];
  let open = true;
  let code = -1;
  const challenged = challengeOf(ws);
  let challenge = "";
  ws.on("message", (data) => {
    const msg = JSON.parse(data.toString()) as Record<string, unknown>;
    if (msg["type"] === "challenge") return;
    const idx = waiters.findIndex((w) => w.type === msg["type"]);
    if (idx >= 0) waiters.splice(idx, 1)[0]!.resolve(msg);
    else inbox.push(msg);
  });
  ws.on("close", (c) => { open = false; code = c; });
  const next = <T = Record<string, unknown>>(type: string, ms = 2000): Promise<T> => {
    const idx = inbox.findIndex((m) => m["type"] === type);
    if (idx >= 0) return Promise.resolve(inbox.splice(idx, 1)[0] as T);
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), ms);
      waiters.push({ type, resolve: (m) => { clearTimeout(timer); resolve(m as T); } });
    });
  };
  return new Promise((resolve) => {
    ws.once("open", async () => {
      challenge = await challenged;
      resolve({
        ws,
        inbox,
        send: (msg) => ws.send(JSON.stringify(signed(msg, challenge))),
        next,
        none: async (type, ms) => {
          await new Promise((r) => setTimeout(r, ms));
          if (inbox.some((m) => m["type"] === type)) throw new Error(`unexpected ${type}`);
        },
        closed: () => (open ? new Promise<number>((r) => ws.on("close", (c) => r(c))) : Promise.resolve(code)),
        close: async () => {
          if (!open) return;
          ws.close();
          await new Promise<void>((r) => ws.on("close", () => r()));
        },
      });
    });
    ws.once("error", () => { /* close carries the verdict */ });
  });
}

const joinAs = (code: string, nick: string, extra: Record<string, unknown> = {}) => ({
  type: "join",
  room: code,
  nick,
  pv: PROTOCOL_VERSION,
  pid: `pid-${code}-${nick}`,
  ...extra,
});

async function member(server: RunningServer, code: string, nick: string): Promise<Peer> {
  const peer = await connect(server);
  peer.send(joinAs(code, nick));
  await peer.next("joined");
  return peer;
}

interface Listed { type: "rooms"; rooms: { id: string; name: string }[] }

/** A listed room with alice (owner) and bob. Returns the listing id. */
async function openRoom(server: RunningServer, code: string, name: string) {
  const alice = await member(server, code, "alice");
  const bob = await member(server, code, "bob");
  alice.send({ type: "room-name", name });
  alice.send({ type: "room-visible", visible: true });
  const watcher = await connect(server);
  watcher.send({ type: "discover" });
  let list = await watcher.next<Listed>("rooms");
  let entry = list.rooms.find((r) => r.name === name);
  while (!entry) {
    list = await watcher.next<Listed>("rooms");
    entry = list.rooms.find((r) => r.name === name);
  }
  return { alice, bob, watcher, listing: entry.id };
}

const askWire = (peer: Peer, listing: string, nick: string) =>
  peer.send({ type: "request-join", listing, nick, pid: `pid-req-${nick}` });

beforeAll(async () => {
  scratch = mkdtempSync(path.join(tmpdir(), "lanchat-req-"));
  execSync(
    `openssl req -x509 -newkey rsa:2048 -keyout ${scratch}/key.pem -out ${scratch}/cert.pem -days 1 -nodes -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost"`,
  );
  const tls = { key: readFileSync(path.join(scratch, "key.pem")), cert: readFileSync(path.join(scratch, "cert.pem")) };
  const generous = () => new RoomStore(undefined, undefined, { requestsPerAddress: 1000 });
  on = await startServer(generous(), { ...tls, heartbeatMs: 60_000, sweepMs: 40 });
  off = await startServer(generous(), { ...tls, heartbeatMs: 60_000, sweepMs: 40, roomDiscovery: false });
  strict = await startServer(new RoomStore(), { ...tls, heartbeatMs: 60_000, sweepMs: 40 });
}, 15_000);

afterAll(async () => {
  await Promise.all([on.stop(), off.stop(), strict.stop()]);
});

describe("join requests over the wire", () => {
  it("runs a request from the list to a joined room, approved by a plain member", async () => {
    const { alice, bob, watcher, listing } = await openRoom(on, "REQ001", "Wire A");
    askWire(watcher, listing, "zed");
    const sent = await watcher.next<{ id: string; ttlMs: number }>("request-sent");
    expect(sent.ttlMs).toBe(REQUEST_TTL_MS);
    expect(await alice.next("join-request")).toMatchObject({ id: sent.id, nick: "zed" });
    expect(await bob.next("join-request")).toMatchObject({ id: sent.id, nick: "zed" });
    // Nothing about the room's code has reached the requester yet.
    expect(JSON.stringify(watcher.inbox)).not.toContain("REQ001");

    bob.send({ type: "request-decide", id: sent.id, approve: true });
    const approved = await watcher.next<{ room: string; token: string }>("request-approved");
    expect(approved.room).toBe("REQ001");
    expect(await alice.next("join-request-resolved")).toEqual({ type: "join-request-resolved", id: sent.id, outcome: "approved", by: "bob" });
    expect(await bob.next("join-request-resolved")).toMatchObject({ outcome: "approved", by: "bob" });

    // The requester joins on a new connection with the token.
    const joiner = await connect(on);
    joiner.send(joinAs(approved.room, "zed", { pid: "pid-req-zed", admit: approved.token }));
    expect(await joiner.next("joined")).toMatchObject({ nick: "zed", room: "REQ001" });
    await Promise.all([alice.close(), bob.close(), watcher.close(), joiner.close()]);
  });

  it("denies, tells every member who decided, and enforces the cooldown", async () => {
    const { alice, bob, watcher, listing } = await openRoom(on, "REQ002", "Wire B");
    askWire(watcher, listing, "zed");
    const sent = await watcher.next<{ id: string }>("request-sent");
    await alice.next("join-request");
    alice.send({ type: "request-decide", id: sent.id, approve: false });
    expect(await watcher.next("request-denied")).toEqual({ type: "request-denied", id: sent.id, reason: "denied" });
    expect(await bob.next("join-request-resolved")).toMatchObject({ outcome: "denied", by: "alice" });
    const again = await connect(on);
    askWire(again, listing, "zed");
    expect(await again.next("error")).toMatchObject({ code: "request-cooldown" });
    await Promise.all([alice.close(), bob.close(), watcher.close(), again.close()]);
  });

  it("makes the first of two simultaneous answers win and tells the other it is too late", async () => {
    const { alice, bob, watcher, listing } = await openRoom(on, "REQ003", "Wire C");
    askWire(watcher, listing, "zed");
    const sent = await watcher.next<{ id: string }>("request-sent");
    await Promise.all([alice.next("join-request"), bob.next("join-request")]);
    alice.send({ type: "request-decide", id: sent.id, approve: true });
    bob.send({ type: "request-decide", id: sent.id, approve: false });
    expect(await bob.next("error")).toMatchObject({ code: "request-gone" });
    expect(await watcher.next("request-approved")).toMatchObject({ id: sent.id });
    await expect(watcher.none("request-denied", 100)).resolves.toBeUndefined();
    await Promise.all([alice.close(), bob.close(), watcher.close()]);
  });

  it("tells members when the requester withdraws or disconnects", async () => {
    const { alice, bob, watcher, listing } = await openRoom(on, "REQ004", "Wire D");
    askWire(watcher, listing, "zed");
    const first = await watcher.next<{ id: string }>("request-sent");
    await alice.next("join-request");
    watcher.send({ type: "request-cancel" });
    expect(await alice.next("join-request-resolved")).toEqual({ type: "join-request-resolved", id: first.id, outcome: "cancelled" });
    await bob.next("join-request-resolved");

    askWire(watcher, listing, "zed");
    const second = await watcher.next<{ id: string }>("request-sent");
    await alice.next("join-request");
    await watcher.close();
    expect(await alice.next("join-request-resolved")).toMatchObject({ id: second.id, outcome: "cancelled" });
    await Promise.all([alice.close(), bob.close()]);
  });

  it("shows a waiting request to a member who joins afterwards", async () => {
    const { alice, bob, watcher, listing } = await openRoom(on, "REQ005", "Wire E");
    askWire(watcher, listing, "zed");
    const sent = await watcher.next<{ id: string }>("request-sent");
    const late = await connect(on);
    late.send(joinAs("REQ005", "carol", { passcode: undefined, admit: undefined }));
    await late.next("joined");
    expect(await late.next("join-request")).toMatchObject({ id: sent.id, nick: "zed" });
    late.send({ type: "request-decide", id: sent.id, approve: true });
    expect(await watcher.next("request-approved")).toMatchObject({ id: sent.id });
    await Promise.all([alice.close(), bob.close(), watcher.close(), late.close()]);
  });

  it("ends the request as closed when the room is locked before the answer", async () => {
    const { alice, bob, watcher, listing } = await openRoom(on, "REQ006", "Wire F");
    askWire(watcher, listing, "zed");
    const sent = await watcher.next<{ id: string }>("request-sent");
    await alice.next("join-request");
    alice.send({ type: "room-lock", locked: true });
    bob.send({ type: "request-decide", id: sent.id, approve: true });
    expect(await watcher.next("request-denied")).toEqual({ type: "request-denied", id: sent.id, reason: "closed" });
    await Promise.all([alice.close(), bob.close(), watcher.close()]);
  });

  it("admits through a passcode room on approval, and the passcode room still refuses a plain join", async () => {
    const alice = await member(on, "REQ007", "alice");
    alice.send({ type: "room-passcode", passcode: "letmein" });
    alice.send({ type: "room-name", name: "Wire G" });
    alice.send({ type: "room-visible", visible: true });
    const watcher = await connect(on);
    watcher.send({ type: "discover" });
    let entry: { id: string } | undefined;
    while (!entry) entry = (await watcher.next<Listed>("rooms")).rooms.find((r) => r.name === "Wire G");
    const plain = await connect(on);
    plain.send(joinAs("REQ007", "zed", { pid: "pid-req-zed" }));
    expect(await plain.next("error")).toMatchObject({ code: "passcode-required" });
    askWire(watcher, entry.id, "zed");
    const sent = await watcher.next<{ id: string }>("request-sent");
    await alice.next("join-request");
    alice.send({ type: "request-decide", id: sent.id, approve: true });
    const approved = await watcher.next<{ token: string }>("request-approved");
    plain.send(joinAs("REQ007", "zed", { pid: "pid-req-zed", admit: approved.token }));
    expect(await plain.next("joined")).toMatchObject({ nick: "zed" });
    await Promise.all([alice.close(), watcher.close(), plain.close()]);
  });

  it("refuses requests from someone in a room, and when discovery is off", async () => {
    const { alice, bob, watcher, listing } = await openRoom(on, "REQ008", "Wire H");
    askWire(alice, listing, "alice2");
    expect(await alice.next("error")).toMatchObject({ code: "in-room" });
    const offWatcher = await connect(off);
    askWire(offWatcher, listing, "zed");
    expect(await offWatcher.next("error")).toMatchObject({ code: "discovery-off" });
    await Promise.all([alice.close(), bob.close(), watcher.close(), offWatcher.close()]);
  });

  it("refuses a request under a member's name, so nobody can pose as one or evict them", async () => {
    const { alice, bob, watcher, listing } = await openRoom(on, "REQ011", "Wire K");
    askWire(watcher, listing, "Alice");
    // alice has a PIN, so a stranger using the name is stopped before any member is asked.
    expect(await watcher.next("error")).toMatchObject({ code: "pin-required" });
    await expect(alice.none("join-request", 150)).resolves.toBeUndefined();
    await Promise.all([alice.close(), bob.close(), watcher.close()]);
  });

  it("refuses an answer from someone who is not in the room", async () => {
    const { alice, bob, watcher, listing } = await openRoom(on, "REQ009", "Wire I");
    askWire(watcher, listing, "zed");
    const sent = await watcher.next<{ id: string }>("request-sent");
    const stranger = await connect(on);
    stranger.send({ type: "request-decide", id: sent.id, approve: true });
    expect(await stranger.next("error")).toMatchObject({ code: "not-in-room" });
    // The requester cannot approve themselves either.
    watcher.send({ type: "request-decide", id: sent.id, approve: true });
    expect(await watcher.next("error")).toMatchObject({ code: "not-in-room" });
    await Promise.all([alice.close(), bob.close(), watcher.close(), stranger.close()]);
  });

  it("applies the per-address request limit on a real server", async () => {
    const { alice, bob, watcher, listing } = await openRoom(strict, "REQ010", "Wire J");
    const probes: Peer[] = [];
    for (let i = 0; i < REQUESTS_PER_ADDRESS; i++) {
      const probe = await connect(strict);
      probe.send({ type: "request-join", listing: "nope", nick: `g${i}` });
      expect(await probe.next("error")).toMatchObject({ code: "request-unavailable" });
      probes.push(probe);
    }
    askWire(watcher, listing, "zed");
    expect(await watcher.next("error")).toMatchObject({ code: "request-rate" });
    await Promise.all([alice.close(), bob.close(), watcher.close(), ...probes.map((p) => p.close())]);
  });
});
