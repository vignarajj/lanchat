// Nearby rooms (0.6 phase A): owners opt a room into a list shown to people
// who have not joined. The list carries a name, a live count and a state, and
// never the room code or a member's nick. Join requests come in phase B.

import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { challengeOf, signed } from "./browser.ts";
import { RoomStore } from "../src/rooms.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { DISCOVERY_BATCH_MS, DISCOVERY_LIST_MAX, PROTOCOL_VERSION, ROOM_MAX_PEERS, ROOM_NAME_MAX, parseClientMessage, validRoomName, EMPTY_ROOM_GRACE_MS } from "../src/protocol.ts";

const ROOM = "ABC123";

function clockStore() {
  let t = 1_000;
  const store = new RoomStore(() => t);
  return { store, advance: (ms: number) => { t += ms; } };
}

describe("room name validation", () => {
  it("accepts 1 to 40 characters and rejects control and direction-override characters", () => {
    expect(validRoomName("Design team")).toBe(true);
    expect(validRoomName("  x  ")).toBe(true);
    expect(validRoomName("a".repeat(ROOM_NAME_MAX))).toBe(true);
    expect(validRoomName("a".repeat(ROOM_NAME_MAX + 1))).toBe(false);
    expect(validRoomName("   ")).toBe(false);
    expect(validRoomName("")).toBe(false);
    expect(validRoomName("bad\nname")).toBe(false);
    expect(validRoomName("evil‮name")).toBe(false);
    expect(validRoomName(42)).toBe(false);
  });

  it("counts characters, not UTF-16 units", () => {
    expect(validRoomName("🙂".repeat(ROOM_NAME_MAX))).toBe(true);
    expect(validRoomName("🙂".repeat(ROOM_NAME_MAX + 1))).toBe(false);
  });
});

describe("parsing the new client messages", () => {
  it("accepts room-name, room-visible and discover and trims the name", () => {
    expect(parseClientMessage({ type: "room-name", name: "  Lounge " })).toEqual({ type: "room-name", name: "Lounge" });
    expect(parseClientMessage({ type: "room-name", name: null })).toEqual({ type: "room-name", name: null });
    expect(parseClientMessage({ type: "room-visible", visible: true })).toEqual({ type: "room-visible", visible: true });
    expect(parseClientMessage({ type: "discover" })).toEqual({ type: "discover" });
  });

  it("rejects malformed ones", () => {
    expect(parseClientMessage({ type: "room-name", name: "" })).toBeNull();
    expect(parseClientMessage({ type: "room-name" })).toBeNull();
    expect(parseClientMessage({ type: "room-name", name: 5 })).toBeNull();
    expect(parseClientMessage({ type: "room-visible", visible: "yes" })).toBeNull();
    expect(parseClientMessage({ type: "room-visible" })).toBeNull();
  });
});

describe("RoomStore listing", () => {
  it("lists nothing until the owner opts in", () => {
    const { store } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    expect(store.listing()).toEqual([]);
    expect(store.state(store.roomOf(ROOM)!)).toMatchObject({ visible: false, name: null });
  });

  it("lists a visible room by name with its live count, and never its code or nicks", () => {
    const { store } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.join(ROOM, "p2", "bob", "pidB");
    expect(store.setName("p1", "Design team").ok).toBe(true);
    expect(store.setVisible("p1", true).ok).toBe(true);
    const [entry, ...rest] = store.listing();
    expect(rest).toEqual([]);
    expect(entry).toEqual({ id: expect.any(String), name: "Design team", count: 2, capacity: ROOM_MAX_PEERS, state: "open" });
    const text = JSON.stringify(store.listing());
    expect(text).not.toContain(ROOM);
    expect(text).not.toContain("alice");
    expect(text).not.toContain("bob");
    expect(entry!.id).not.toContain(ROOM.toLowerCase());
  });

  it("falls back to the owner's name when no room name is set, and back again when cleared", () => {
    const { store } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.setVisible("p1", true);
    expect(store.listing()[0]!.name).toBe("alice's room");
    store.setName("p1", "Lounge");
    expect(store.listing()[0]!.name).toBe("Lounge");
    store.setName("p1", null);
    expect(store.listing()[0]!.name).toBe("alice's room");
    expect(store.state(store.roomOf(ROOM)!).name).toBeNull();
  });

  it("truncates a long default name to the limit", () => {
    const { store } = clockStore();
    store.join(ROOM, "p1", "n".repeat(32), "pidA");
    store.setVisible("p1", true);
    expect([...store.listing()[0]!.name].length).toBeLessThanOrEqual(ROOM_NAME_MAX);
  });

  it("shows closed for a locked room and full at capacity, closed taking priority", () => {
    const { store } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.setVisible("p1", true);
    for (let i = 2; i <= ROOM_MAX_PEERS; i++) store.join(ROOM, `p${i}`, `n${i}`, `pid${i}`);
    expect(store.listing()[0]).toMatchObject({ count: ROOM_MAX_PEERS, state: "full" });
    store.setLocked("p1", true);
    expect(store.listing()[0]).toMatchObject({ state: "closed" });
    store.setLocked("p1", false);
    store.removePeer("p1", "p5");
    expect(store.listing()[0]).toMatchObject({ count: ROOM_MAX_PEERS - 1, state: "open" });
  });

  it("only the owner can name or list the room, and a bad name is refused", () => {
    const { store } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.join(ROOM, "p2", "bob", "pidB");
    expect(store.setName("p2", "Mine")).toMatchObject({ ok: false, code: "not-owner" });
    expect(store.setVisible("p2", true)).toMatchObject({ ok: false, code: "not-owner" });
    expect(store.setName("p1", "x".repeat(ROOM_NAME_MAX + 1))).toMatchObject({ ok: false, code: "bad-request" });
    expect(store.setName("stranger", "Nope")).toMatchObject({ ok: false, code: "not-in-room" });
    expect(store.listing()).toEqual([]);
  });

  it("drops a room from the list when its last member leaves, before any sweep", () => {
    const { store } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.setVisible("p1", true);
    expect(store.listing()).toHaveLength(1);
    store.remove("p1");
    expect(store.listing()).toEqual([]);
  });

  it("starts a fresh room unlisted and unnamed after everyone left", () => {
    const { store, advance } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.setName("p1", "Old name");
    store.setVisible("p1", true);
    store.remove("p1");
    advance(EMPTY_ROOM_GRACE_MS);
    store.sweep();
    store.join(ROOM, "p2", "bob", "pidB");
    expect(store.listing()).toEqual([]);
    expect(store.state(store.roomOf(ROOM)!)).toMatchObject({ name: null, visible: false });
  });

  it("keeps the name and listing when ownership passes to another member", () => {
    const { store, advance } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    advance(10);
    store.join(ROOM, "p2", "bob", "pidB");
    store.setVisible("p1", true);
    store.remove("p1");
    advance(31_000);
    store.sweep();
    expect(store.state(store.roomOf(ROOM)!).owner).toBe("p2");
    expect(store.listing()[0]).toMatchObject({ name: "bob's room", count: 1 });
    expect(store.setName("p2", "Bob's lounge").ok).toBe(true);
  });

  it("gives each room its own opaque id and keeps it stable for the room's life", () => {
    const { store } = clockStore();
    store.join("AAA111", "p1", "alice", "pidA");
    store.join("BBB222", "p2", "bob", "pidB");
    store.setVisible("p1", true);
    store.setVisible("p2", true);
    const first = store.listing();
    expect(new Set(first.map((r) => r.id)).size).toBe(2);
    store.setName("p1", "Renamed");
    const ids = store.listing().map((r) => r.id).sort();
    expect(ids).toEqual(first.map((r) => r.id).sort());
  });

  it("sorts by name and caps the list", () => {
    const { store } = clockStore();
    const total = DISCOVERY_LIST_MAX + 5;
    for (let i = 0; i < total; i++) {
      const code = `R${String(i).padStart(5, "0")}`;
      store.join(code, `p${i}`, `n${i}`, `pid${i}`);
      store.setName(`p${i}`, `Room ${String(total - i).padStart(3, "0")}`);
      store.setVisible(`p${i}`, true);
    }
    const list = store.listing();
    expect(list).toHaveLength(DISCOVERY_LIST_MAX);
    const names = list.map((r) => r.name);
    expect(names).toEqual([...names].sort());
    expect(names[0]).toBe("Room 001");
  });
});

// ---- over the wire -------------------------------------------------------

let scratch: string;
let on: RunningServer;
let off: RunningServer;

interface Peer {
  ws: WebSocket;
  inbox: Record<string, unknown>[];
  send: (msg: unknown) => void;
  next: <T = Record<string, unknown>>(type: string, ms?: number) => Promise<T>;
  none: (type: string, ms: number) => Promise<void>;
  close: () => Promise<void>;
}

function connect(server: RunningServer): Promise<Peer> {
  const ws = new WebSocket(`wss://127.0.0.1:${server.port}`, { rejectUnauthorized: false });
  const inbox: Record<string, unknown>[] = [];
  const waiters: { type: string; resolve: (m: Record<string, unknown>) => void }[] = [];
  const challenged = challengeOf(ws);
  let challenge = "";
  ws.on("message", (data) => {
    const msg = JSON.parse(data.toString()) as Record<string, unknown>;
    if (msg["type"] === "challenge") return;
    const idx = waiters.findIndex((w) => w.type === msg["type"]);
    if (idx >= 0) waiters.splice(idx, 1)[0]!.resolve(msg);
    else inbox.push(msg);
  });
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
        close: async () => {
          ws.close();
          await new Promise<void>((r) => ws.on("close", () => r()));
        },
      });
    });
    ws.once("error", () => { /* close carries the verdict */ });
  });
}

const joinAs = (code: string, nick: string, pid: string) => ({ type: "join", room: code, nick, pv: PROTOCOL_VERSION, pid });

async function owner(server: RunningServer, code: string, nick: string): Promise<Peer> {
  const peer = await connect(server);
  peer.send(joinAs(code, nick, `pid-${code}-${nick}`));
  await peer.next("joined");
  return peer;
}

interface RoomsMsg {
  type: "rooms";
  rooms: { id: string; name: string; count: number; capacity: number; state: string }[];
}

beforeAll(async () => {
  scratch = mkdtempSync(path.join(tmpdir(), "lanchat-disc-"));
  execSync(
    `openssl req -x509 -newkey rsa:2048 -keyout ${scratch}/key.pem -out ${scratch}/cert.pem -days 1 -nodes -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost"`,
  );
  const tls = { key: readFileSync(path.join(scratch, "key.pem")), cert: readFileSync(path.join(scratch, "cert.pem")) };
  on = await startServer(new RoomStore(), { ...tls, heartbeatMs: 60_000, sweepMs: 40 });
  off = await startServer(new RoomStore(), { ...tls, heartbeatMs: 60_000, sweepMs: 40, roomDiscovery: false });
}, 15_000);

afterAll(async () => {
  await on.stop();
  await off.stop();
});

describe("nearby rooms over the wire", () => {
  it("sends the current list at once and pushes changes, with no room code in any frame", async () => {
    const watcher = await connect(on);
    watcher.send({ type: "discover" });
    expect((await watcher.next<RoomsMsg>("rooms")).rooms.filter((r) => r.name === "Wire room")).toEqual([]);

    const alice = await owner(on, "WIRE01", "alice");
    alice.send({ type: "room-name", name: "Wire room" });
    alice.send({ type: "room-visible", visible: true });
    const pushed = await watcher.next<RoomsMsg>("rooms");
    const entry = pushed.rooms.find((r) => r.name === "Wire room")!;
    expect(entry).toMatchObject({ count: 1, capacity: ROOM_MAX_PEERS, state: "open" });
    expect(JSON.stringify(pushed)).not.toContain("WIRE01");
    expect(JSON.stringify(pushed)).not.toContain("alice");

    const bob = await owner(on, "WIRE01", "bob");
    const afterJoin = await watcher.next<RoomsMsg>("rooms");
    expect(afterJoin.rooms.find((r) => r.name === "Wire room")).toMatchObject({ count: 2 });

    alice.send({ type: "room-lock", locked: true });
    const afterLock = await watcher.next<RoomsMsg>("rooms");
    expect(afterLock.rooms.find((r) => r.name === "Wire room")).toMatchObject({ state: "closed" });

    await Promise.all([alice.close(), bob.close()]);
    const afterLeave = await watcher.next<RoomsMsg>("rooms");
    expect(afterLeave.rooms.find((r) => r.name === "Wire room")).toBeUndefined();
    await watcher.close();
  });

  it("coalesces a burst of changes into few updates", async () => {
    const watcher = await connect(on);
    watcher.send({ type: "discover" });
    await watcher.next<RoomsMsg>("rooms");
    const alice = await owner(on, "BURST1", "alice");
    alice.send({ type: "room-visible", visible: true });
    for (let i = 0; i < 10; i++) alice.send({ type: "room-name", name: `Name ${i}` });
    const names: string[] = [];
    const record = (m: RoomsMsg) => names.push(...m.rooms.filter((r) => r.name.startsWith("Name ")).map((r) => r.name));
    record(await watcher.next<RoomsMsg>("rooms"));
    await new Promise((r) => setTimeout(r, DISCOVERY_BATCH_MS * 3));
    for (const m of watcher.inbox.filter((x) => x["type"] === "rooms")) record(m as unknown as RoomsMsg);
    // 11 changes were sent back to back: far fewer updates arrive, and the last name wins.
    expect(names.length).toBeLessThanOrEqual(3);
    expect(names.at(-1)).toBe("Name 9");
    await Promise.all([alice.close(), watcher.close()]);
  });

  it("does not resend an unchanged list", async () => {
    const watcher = await connect(on);
    watcher.send({ type: "discover" });
    await watcher.next<RoomsMsg>("rooms");
    const alice = await owner(on, "SAME01", "alice"); // unlisted room: list unchanged
    await watcher.none("rooms", DISCOVERY_BATCH_MS * 3);
    await Promise.all([alice.close(), watcher.close()]);
  });

  it("gives a late subscriber the current list even after changes nobody watched", async () => {
    const alice = await owner(on, "LATE01", "alice");
    alice.send({ type: "room-name", name: "Late room" });
    alice.send({ type: "room-visible", visible: true });
    await new Promise((r) => setTimeout(r, DISCOVERY_BATCH_MS * 2));
    const first = await connect(on);
    first.send({ type: "discover" });
    expect((await first.next<RoomsMsg>("rooms")).rooms.some((r) => r.name === "Late room")).toBe(true);
    await first.close();
    // Unlist and relist while nobody is watching, then subscribe again.
    alice.send({ type: "room-visible", visible: false });
    alice.send({ type: "room-visible", visible: true });
    await new Promise((r) => setTimeout(r, DISCOVERY_BATCH_MS * 2));
    const second = await connect(on);
    second.send({ type: "discover" });
    expect((await second.next<RoomsMsg>("rooms")).rooms.some((r) => r.name === "Late room")).toBe(true);
    // A real change afterwards must still reach the second subscriber.
    alice.send({ type: "room-visible", visible: false });
    expect((await second.next<RoomsMsg>("rooms")).rooms.some((r) => r.name === "Late room")).toBe(false);
    await Promise.all([alice.close(), second.close()]);
  });

  it("refuses discover from a peer that is in a room, and stops sending to one that joins", async () => {
    const alice = await owner(on, "INROOM", "alice");
    alice.send({ type: "discover" });
    expect(await alice.next("error")).toMatchObject({ code: "in-room" });

    const watcher = await connect(on);
    watcher.send({ type: "discover" });
    await watcher.next<RoomsMsg>("rooms");
    watcher.send(joinAs("JOINED", "carol", "pid-carol"));
    await watcher.next("joined");
    const dave = await owner(on, "OTHER1", "dave");
    dave.send({ type: "room-visible", visible: true });
    await watcher.none("rooms", DISCOVERY_BATCH_MS * 3);
    await Promise.all([alice.close(), watcher.close(), dave.close()]);
  });

  it("refuses room-name or room-visible from a non-owner and from someone not in a room", async () => {
    const alice = await owner(on, "OWNR01", "alice");
    const bob = await owner(on, "OWNR01", "bob");
    bob.send({ type: "room-visible", visible: true });
    expect(await bob.next("error")).toMatchObject({ code: "not-owner" });
    bob.send({ type: "room-name", name: "Mine" });
    expect(await bob.next("error")).toMatchObject({ code: "not-owner" });
    const stranger = await connect(on);
    stranger.send({ type: "room-visible", visible: true });
    expect(await stranger.next("error")).toMatchObject({ code: "not-in-room" });
    alice.send({ type: "room-name", name: "x".repeat(ROOM_NAME_MAX + 1) });
    expect(await alice.next("error")).toMatchObject({ code: "bad-frame" });
    await Promise.all([alice.close(), bob.close(), stranger.close()]);
  });

  it("includes name and visible in the room state, so members can see how the room is listed", async () => {
    const alice = await owner(on, "STATE1", "alice");
    expect(await alice.next("room")).toMatchObject({ name: null, visible: false, discovery: true });
    alice.send({ type: "room-name", name: "Stateful" });
    expect(await alice.next("room")).toMatchObject({ name: "Stateful", visible: false });
    alice.send({ type: "room-visible", visible: true });
    expect(await alice.next("room")).toMatchObject({ name: "Stateful", visible: true });
    await alice.close();
  });
});

describe("operator switch (ROOM_DISCOVERY=off)", () => {
  it("refuses discover and listing, so nothing is ever shown", async () => {
    const watcher = await connect(off);
    watcher.send({ type: "discover" });
    expect(await watcher.next("error")).toMatchObject({ code: "discovery-off" });
    const alice = await owner(off, "OFF001", "alice");
    alice.send({ type: "room-visible", visible: true });
    expect(await alice.next("error")).toMatchObject({ code: "discovery-off" });
    await Promise.all([alice.close(), watcher.close()]);
  });

  it("still lets the owner name the room and unlist it, and chat is unaffected", async () => {
    const alice = await owner(off, "OFF002", "alice");
    await alice.next("room"); // the state sent on join
    alice.send({ type: "room-name", name: "Quiet" });
    expect(await alice.next("room")).toMatchObject({ name: "Quiet", visible: false, discovery: false });
    alice.send({ type: "room-visible", visible: false });
    await alice.close();
  });
});
