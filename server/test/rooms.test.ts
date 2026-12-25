import { describe, expect, it } from "vitest";
import { RoomStore } from "../src/rooms.ts";
import { generateRoomCode } from "../src/protocol.ts";

// Plan contract under test: rooms are signaling boundaries with at most five
// peers, unique readable codes, no nick collisions, and ephemeral lifetime.

describe("RoomStore", () => {
  it("creates a room on first join and reports the full roster", () => {
    const store = new RoomStore();
    const a = store.join("ABC123", "p1", "alice");
    expect(a.ok).toBe(true);
    if (!a.ok) throw a;
    expect(a.self).toEqual({ id: "p1", nick: "alice" });
    expect(a.peers).toEqual([{ id: "p1", nick: "alice" }]);
  });

  it("shows new joiners the peers already present", () => {
    const store = new RoomStore();
    store.join("ABC123", "p1", "alice");
    const b = store.join("ABC123", "p2", "bob");
    expect(b.ok).toBe(true);
    if (!b.ok) throw b;
    expect(b.peers).toEqual([
      { id: "p1", nick: "alice" },
      { id: "p2", nick: "bob" },
    ]);
  });

  it("holds 100 people and refuses the 101st with a message that names no number", () => {
    const store = new RoomStore();
    for (let i = 0; i < 100; i++) {
      const joined = store.join("ABC123", `p${i}`, `n${i}`);
      expect(joined.ok).toBe(true);
    }
    const next = store.join("ABC123", "p900", "one-more");
    expect(next).toMatchObject({ ok: false, code: "room-full", message: "the room is full" });
  });

  it("takes over the same browser profile even when the nickname changed", () => {
    const store = new RoomStore();
    store.join("ABC123", "p1", "alice", "profile-1");
    const takeover = store.join("ABC123", "p2", "alice-renamed", "profile-1");
    expect(takeover).toMatchObject({ ok: true, takeover: { evictedIds: ["p1"] } });
    const room = store.roomOf("ABC123");
    expect(room?.peers.has("p1")).toBe(false);
    expect(room?.peers.get("p2")?.nick).toBe("alice-renamed");
  });

  it("takes over duplicate live nicks instead of rejecting (duplicate-tab policy)", () => {
    const store = new RoomStore();
    store.join("ABC123", "p1", "alice");
    const dup = store.join("ABC123", "p2", "alice");
    expect(dup).toMatchObject({ ok: true, takeover: { evictedIds: ["p1"] } });
    const room = store.roomOf("ABC123");
    expect(room?.peers.has("p1")).toBe(false);
    expect(room?.peers.get("p2")?.nick).toBe("alice");
  });

  it("rejects malformed room codes", () => {
    const store = new RoomStore();
    expect(store.join("AB23", "p1", "a")).toMatchObject({ ok: false, code: "bad-code" });
    expect(store.join("TOOLONG9", "p1", "a")).toMatchObject({ ok: false, code: "bad-code" });
    expect(store.join("ab12cd", "p1", "a")).toMatchObject({ ok: false, code: "bad-code" });
  });

  it("routes only between live room peers", () => {
    const store = new RoomStore();
    store.join("ABC123", "p1", "alice");
    store.join("ABC123", "p2", "bob");
    expect(store.route("p1", "p2")).toBe("delivered");
    expect(store.route("p1", "ghost")).toBe("unknown-peer");
    expect(store.route("nobody", "p2")).toBe("closed");
  });

  it("removes a peer from its room so leavers stop appearing in the roster", () => {
    const store = new RoomStore();
    store.join("ABC123", "p1", "alice");
    store.join("ABC123", "p2", "bob");
    const removed = store.remove("p1");
    expect(removed).not.toBeNull();
    expect(removed!.changed).toBe(true);
    expect(store.liveRoster(removed!.room)).toEqual([{ id: "p2", nick: "bob" }]);
    expect(store.route("p1", "p2")).toBe("closed");
  });

  it("drops empty rooms on sweep, keeps rooms with live peers", () => {
    const store = new RoomStore();
    store.join("ABC123", "p1", "alice");
    store.join("XYZ999", "p2", "solo");
    store.remove("p2");
    store.sweep();
    expect(store.roomOf("XYZ999")).toBeUndefined();
    expect(store.size()).toBe(1);
  });

  it("loses every room on restart — a fresh store knows nothing", () => {
    const store = new RoomStore();
    store.join("ABC123", "p1", "alice");
    const restarted = new RoomStore();
    expect(restarted.size()).toBe(0);
    expect(restarted.roomOf("ABC123")).toBeUndefined();
  });

  it("mints codes from the unambiguous alphabet at the agreed length", () => {
    const code = generateRoomCode();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });
});
