import { describe, expect, it } from "vitest";
import { RoomStore } from "../src/rooms.ts";
import { EMPTY_ROOM_GRACE_MS, OWNER_GRACE_MS, PASSCODE_ATTEMPTS, PASSCODE_WINDOW_MS, parseClientMessage, validPasscode } from "../src/protocol.ts";

// Room controls (0.5 phase 2): the creator owns the room; the owner can lock
// it, require a passcode from newcomers and remove members. Ownership passes
// to the longest-present member after the owner has been gone OWNER_GRACE_MS.

function clockStore() {
  let t = 1_000;
  const store = new RoomStore(() => t);
  return { store, advance: (ms: number) => { t += ms; } };
}

const ROOM = "ABC123";

describe("room ownership", () => {
  it("makes the creator the owner and reports it in the room state", () => {
    const { store } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.join(ROOM, "p2", "bob", "pidB");
    expect(store.state(store.roomOf(ROOM)!)).toEqual({ owner: "p1", locked: false, passcode: false, name: null, visible: false,
      members: [{ pid: "pidA", nick: "alice" }, { pid: "pidB", nick: "bob" }], removed: [],
    });
  });

  it("keeps ownership when the owner reconnects within the grace period", () => {
    const { store, advance } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.join(ROOM, "p2", "bob", "pidB");
    store.remove("p1");
    expect(store.state(store.roomOf(ROOM)!).owner).toBeNull();
    advance(OWNER_GRACE_MS - 1);
    store.sweep();
    store.join(ROOM, "p3", "alice", "pidA");
    advance(OWNER_GRACE_MS * 2);
    store.sweep();
    expect(store.state(store.roomOf(ROOM)!).owner).toBe("p3");
  });

  it("hands ownership to the longest-present member after the grace period", () => {
    const { store, advance } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    advance(10);
    store.join(ROOM, "p2", "bob", "pidB");
    advance(10);
    store.join(ROOM, "p3", "carol", "pidC");
    store.remove("p1");
    advance(OWNER_GRACE_MS);
    const changed = store.sweep();
    expect(changed.map((r) => r.code)).toEqual([ROOM]);
    expect(store.state(store.roomOf(ROOM)!).owner).toBe("p2");
    // The old owner coming back is an ordinary member now.
    store.join(ROOM, "p4", "alice", "pidA");
    expect(store.state(store.roomOf(ROOM)!).owner).toBe("p2");
  });

  it("keeps ownership while another tab of the owner is still connected", () => {
    const { store, advance } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.join(ROOM, "p2", "bob", "pidB");
    const takeover = store.join(ROOM, "p3", "alice", "pidA");
    expect(takeover).toMatchObject({ ok: true, takeover: { evictedIds: ["p1"] } });
    store.remove("p1"); // the evicted socket closes
    advance(OWNER_GRACE_MS * 2);
    store.sweep();
    expect(store.state(store.roomOf(ROOM)!).owner).toBe("p3");
  });

  it("starts an emptied room afresh once the wait is over, so its controls do not outlive it", () => {
    const { store, advance } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.setLocked("p1", true);
    store.remove("p1");
    advance(EMPTY_ROOM_GRACE_MS);
    const joined = store.join(ROOM, "p2", "bob", "pidB");
    expect(joined.ok).toBe(true);
    expect(store.state(store.roomOf(ROOM)!)).toEqual({ owner: "p2", locked: false, passcode: false, name: null, visible: false, members: [{ pid: "pidB", nick: "bob" }], removed: [] });
  });
});

describe("room lock", () => {
  it("refuses newcomers but lets members back in", () => {
    const { store } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.join(ROOM, "p2", "bob", "pidB");
    expect(store.setLocked("p1", true).ok).toBe(true);
    expect(store.join(ROOM, "p3", "carol", "pidC")).toMatchObject({ ok: false, code: "room-locked" });
    store.remove("p2");
    expect(store.join(ROOM, "p4", "bob", "pidB").ok).toBe(true);
    expect(store.setLocked("p1", false).ok).toBe(true);
    expect(store.join(ROOM, "p5", "carol", "pidC").ok).toBe(true);
  });

  it("is owner-only", () => {
    const { store } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.join(ROOM, "p2", "bob", "pidB");
    expect(store.setLocked("p2", true)).toMatchObject({ ok: false, code: "not-owner" });
    expect(store.setLocked("p9", true)).toMatchObject({ ok: false, code: "not-in-room" });
    expect(store.state(store.roomOf(ROOM)!).locked).toBe(false);
  });
});

describe("room passcode", () => {
  it("asks newcomers for the passcode and checks it", () => {
    const { store } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    expect(store.setPasscode("p1", " open-sesame ").ok).toBe(true);
    expect(store.state(store.roomOf(ROOM)!).passcode).toBe(true);
    expect(store.join(ROOM, "p2", "bob", "pidB")).toMatchObject({ ok: false, code: "passcode-required" });
    expect(store.join(ROOM, "p2", "bob", "pidB", { passcode: "nope", address: "a" })).toMatchObject({
      ok: false,
      code: "passcode-wrong",
    });
    expect(store.join(ROOM, "p2", "bob", "pidB", { passcode: "open-sesame", address: "a" }).ok).toBe(true);
    // Members do not need it again.
    store.remove("p2");
    expect(store.join(ROOM, "p3", "bob", "pidB").ok).toBe(true);
  });

  it("locks an address out after too many wrong passcodes, per window", () => {
    const { store, advance } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.setPasscode("p1", "secret1");
    for (let i = 0; i < PASSCODE_ATTEMPTS; i++) {
      expect(store.join(ROOM, "px", "eve", "pidE", { passcode: "guess", address: "10.0.0.9" })).toMatchObject({
        code: "passcode-wrong",
      });
    }
    // Even the right passcode waits out the window.
    expect(store.join(ROOM, "px", "eve", "pidE", { passcode: "secret1", address: "10.0.0.9" })).toMatchObject({
      code: "passcode-locked-out",
    });
    // Another address is unaffected.
    expect(store.join(ROOM, "py", "bob", "pidB", { passcode: "secret1", address: "10.0.0.7" }).ok).toBe(true);
    advance(PASSCODE_WINDOW_MS);
    expect(store.join(ROOM, "px", "eve", "pidE", { passcode: "secret1", address: "10.0.0.9" }).ok).toBe(true);
  });

  it("can be cleared, and rejects passcodes out of range", () => {
    const { store } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    expect(store.setPasscode("p1", "abc")).toMatchObject({ ok: false, code: "bad-request" });
    store.setPasscode("p1", "abcd");
    expect(store.setPasscode("p1", null).ok).toBe(true);
    expect(store.join(ROOM, "p2", "bob", "pidB").ok).toBe(true);
  });

  it("validates passcodes and parses the control messages", () => {
    expect(validPasscode("abcd")).toBe(true);
    expect(validPasscode("  ab  ")).toBe(false);
    expect(validPasscode("x".repeat(33))).toBe(false);
    expect(validPasscode("abc\u0007d")).toBe(false);
    expect(parseClientMessage({ type: "room-lock", locked: true })).toEqual({ type: "room-lock", locked: true });
    expect(parseClientMessage({ type: "room-lock", locked: "yes" })).toBeNull();
    expect(parseClientMessage({ type: "room-passcode", passcode: null })).toEqual({ type: "room-passcode", passcode: null });
    expect(parseClientMessage({ type: "room-passcode", passcode: "ab" })).toBeNull();
    expect(parseClientMessage({ type: "room-remove", peer: "p2" })).toEqual({ type: "room-remove", peer: "p2" });
    expect(parseClientMessage({ type: "room-remove", peer: "" })).toBeNull();
  });
});

describe("removing a member", () => {
  it("drops the member and bars that profile from rejoining", () => {
    const { store } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.join(ROOM, "p2", "bob", "pidB");
    const removed = store.removePeer("p1", "p2");
    expect(removed.ok).toBe(true);
    expect(store.liveRoster(store.roomOf(ROOM)!)).toEqual([{ id: "p1", nick: "alice", pid: "pidA" }]);
    expect(store.join(ROOM, "p3", "robert", "pidB")).toMatchObject({ ok: false, code: "removed" });
  });

  it("is owner-only and cannot remove the owner or an unknown peer", () => {
    const { store } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.join(ROOM, "p2", "bob", "pidB");
    expect(store.removePeer("p2", "p1")).toMatchObject({ ok: false, code: "not-owner" });
    expect(store.removePeer("p1", "p1")).toMatchObject({ ok: false, code: "unknown-peer" });
    expect(store.removePeer("p1", "p9")).toMatchObject({ ok: false, code: "unknown-peer" });
    expect(store.liveRoster(store.roomOf(ROOM)!)).toHaveLength(2);
  });
});

describe("an emptied room", () => {
  it("keeps its settings long enough for its only member to refresh", () => {
    const { store, advance } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.setLocked("p1", true);
    store.setVisible("p1", true);
    store.remove("p1");
    advance(EMPTY_ROOM_GRACE_MS - 1);
    store.sweep();
    expect(store.listing()).toEqual([]);
    expect(store.join(ROOM, "p9", "mallory", "pidM")).toMatchObject({ ok: false, code: "room-locked" });
    expect(store.join(ROOM, "p2", "alice", "pidA").ok).toBe(true);
    expect(store.state(store.roomOf(ROOM)!)).toMatchObject({ owner: "p2", locked: true, visible: true });
  });

  it("is forgotten once the wait is over", () => {
    const { store, advance } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.setLocked("p1", true);
    store.remove("p1");
    advance(EMPTY_ROOM_GRACE_MS);
    store.sweep();
    expect(store.roomOf(ROOM)).toBeUndefined();
    expect(store.join(ROOM, "p2", "bob", "pidB").ok).toBe(true);
  });

  it("with no settings goes at once, as before", () => {
    const { store } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.remove("p1");
    store.sweep();
    expect(store.roomOf(ROOM)).toBeUndefined();
  });
});

describe("the room's creator", () => {
  const made = { creator: true };

  it("is the owner again on coming back, after someone else has stood in", () => {
    const { store, advance } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA", made);
    advance(10);
    store.join(ROOM, "p2", "bob", "pidB");
    store.remove("p1");
    advance(OWNER_GRACE_MS);
    store.sweep();
    expect(store.state(store.roomOf(ROOM)!).owner).toBe("p2");
    store.join(ROOM, "p3", "alice", "pidA", made);
    expect(store.state(store.roomOf(ROOM)!).owner).toBe("p3");
  });

  it("gets the room back when someone else reconnects first after a restart", () => {
    const { store } = clockStore();
    store.join(ROOM, "p2", "bob", "pidB");
    expect(store.state(store.roomOf(ROOM)!).owner).toBe("p2");
    store.join(ROOM, "p1", "alice", "pidA", made);
    expect(store.state(store.roomOf(ROOM)!).owner).toBe("p1");
  });

  it("cannot be replaced by a later claim", () => {
    const { store } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA", made);
    store.join(ROOM, "p2", "bob", "pidB", made);
    expect(store.state(store.roomOf(ROOM)!).owner).toBe("p1");
  });

  it("is told apart on the wire by a boolean", () => {
    const join = { type: "join", room: ROOM, nick: "alice", pv: 1 };
    expect(parseClientMessage({ ...join, creator: true })).toMatchObject({ creator: true });
    expect(parseClientMessage({ ...join, creator: "yes" })).toBeNull();
  });
});

describe("who has joined", () => {
  it("names members who left, and forgets those the owner removed", () => {
    const { store } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.join(ROOM, "p2", "bob", "pidB");
    store.join(ROOM, "p3", "carol", "pidC");
    store.remove("p2");
    store.sweep();
    store.removePeer("p1", "p3");
    const state = store.state(store.roomOf(ROOM)!);
    expect(state.members).toEqual([{ pid: "pidA", nick: "alice" }, { pid: "pidB", nick: "bob" }]);
    expect(state.removed).toEqual(["pidC"]);
  });
});

describe("deleting a room", () => {
  it("is for the owner only, and the code stays closed", () => {
    const { store } = clockStore();
    store.join(ROOM, "p1", "alice", "pidA");
    store.join(ROOM, "p2", "bob", "pidB");
    expect(store.deleteRoom("p2")).toMatchObject({ ok: false, code: "not-owner" });
    const outcome = store.deleteRoom("p1");
    expect(outcome.ok && [...outcome.room.peers.keys()]).toEqual(["p1", "p2"]);
    expect(store.roomOf(ROOM)).toBeUndefined();
    expect(store.join(ROOM, "p3", "bob", "pidB")).toMatchObject({ ok: false, code: "room-deleted" });
    expect(parseClientMessage({ type: "room-delete" })).toEqual({ type: "room-delete" });
  });
});
