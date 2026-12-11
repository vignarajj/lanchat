import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AdminStore, AdminStoreError } from "../src/admin-store.ts";
import { EMPTY_ROOM_GRACE_MS, OWNER_GRACE_MS, parseClientMessage } from "../src/protocol.ts";
import { RoomStore, type SavedRoom } from "../src/rooms.ts";

const ROOM = "ABC234";
const ADMIN = "admin-token";

function managed(rooms: SavedRoom[] = []) {
  let t = 1_000;
  let saved: SavedRoom[] = rooms;
  const signedIn = new Set([ADMIN]);
  const store = new RoomStore(() => t);
  store.manage({ rooms, isAdmin: (token) => signedIn.has(token), save: (next) => { saved = next; } });
  return {
    store,
    signedIn,
    saved: () => saved,
    advance: (ms: number) => { t += ms; },
    state: () => store.state(store.roomOf(ROOM)!),
    asAdmin: (id = "a") => store.join(ROOM, id, "ada", "pidAda", { adminToken: ADMIN }),
    asMember: (id = "m", nick = "mo", options: { passcode?: string; creator?: boolean; adminToken?: string } = {}) =>
      store.join(ROOM, id, nick, `pid-${nick}`, options),
  };
}

describe("admin-only rooms", () => {
  it("are made only by the admin: an unknown code is refused", () => {
    const { store, asMember, asAdmin } = managed();
    expect(asMember("m", "mo", { creator: true })).toMatchObject({ ok: false, code: "no-room" });
    expect(asAdmin()).toMatchObject({ ok: false, code: "no-room" });
    expect(store.size()).toBe(0);
    expect(store.createRoom(ROOM, "Design")).toMatchObject({ ok: true });
    expect(asMember()).toMatchObject({ ok: true });
  });

  it("can be given an old code, and refuse a bad or taken one", () => {
    const { store } = managed();
    expect(store.createRoom("nope")).toMatchObject({ ok: false, code: "bad-code" });
    expect(store.createRoom(ROOM, " ")).toMatchObject({ ok: false, code: "bad-request" });
    expect(store.createRoom(ROOM)).toMatchObject({ ok: true });
    expect(store.createRoom(ROOM)).toMatchObject({ ok: false, code: "room-exists" });
    const fresh = store.createRoom();
    expect(fresh.ok && /^[A-Z0-9]{6}$/.test(fresh.room.code)).toBe(true);
  });

  it("give owner controls to the admin only, and never hand them on", () => {
    const { store, asAdmin, asMember, state, advance } = managed();
    store.createRoom(ROOM);
    asMember("m1", "mo", { creator: true });
    expect(state().owner).toBeNull();
    expect(store.setLocked("m1", true)).toMatchObject({ ok: false, code: "not-owner" });
    asAdmin("a");
    expect(state().owner).toBe("a");
    expect(store.setLocked("a", true)).toMatchObject({ ok: true });
    store.remove("a");
    advance(OWNER_GRACE_MS * 3);
    store.sweep();
    expect(state().owner).toBeNull();
  });

  it("take the controls back when the sign-in ends", () => {
    const { store, signedIn, asAdmin, state } = managed();
    store.createRoom(ROOM);
    asAdmin("a");
    expect(store.roomsWithAdmins().map((r) => r.code)).toEqual([ROOM]);
    signedIn.delete(ADMIN);
    expect(state().owner).toBeNull();
    expect(store.setVisible("a", true)).toMatchObject({ ok: false, code: "not-owner" });
  });

  it("treat a made-up admin token as a member's", () => {
    const { store, asMember, state } = managed();
    store.createRoom(ROOM);
    asMember("m", "mo", { adminToken: "guess" });
    expect(state().owner).toBeNull();
  });

  it("let the admin in past a lock, a passcode and a removal, and keep the admin from being removed", () => {
    const { store, asAdmin, asMember } = managed();
    store.createRoom(ROOM);
    asAdmin("a");
    asMember("m", "mo");
    expect(store.removePeer("a", "m")).toMatchObject({ ok: true });
    expect(asMember("m2", "mo")).toMatchObject({ ok: false, code: "removed" });
    expect(store.setPasscode("a", "open sesame")).toMatchObject({ ok: true });
    expect(store.setLocked("a", true)).toMatchObject({ ok: true });
    store.remove("a");
    expect(store.join(ROOM, "a2", "other admin browser", "pidNew", { adminToken: ADMIN })).toMatchObject({ ok: true });
    expect(store.join(ROOM, "a3", "mo", "pid-mo", { adminToken: ADMIN })).toMatchObject({ ok: true });
    asAdmin("a4");
    expect(store.removePeer("a4", "a3")).toMatchObject({ ok: false });
  });

  it("stay when everyone has left, until the admin deletes them", () => {
    const { store, asAdmin, advance, saved } = managed();
    store.createRoom(ROOM);
    asAdmin("a");
    store.remove("a");
    advance(EMPTY_ROOM_GRACE_MS * 10);
    store.sweep();
    expect(store.size()).toBe(1);
    asAdmin("b");
    expect(store.deleteRoom("b")).toMatchObject({ ok: true });
    expect(saved()).toEqual([]);
    expect(asAdmin("c")).toMatchObject({ ok: false, code: "room-deleted" });
    expect(store.createRoom(ROOM)).toMatchObject({ ok: true });
    expect(asAdmin("d")).toMatchObject({ ok: true });
  });

  it("come back after a restart with their name, lock, passcode, members and removals", () => {
    const before = managed();
    before.store.createRoom(ROOM, "Design");
    before.asAdmin("a");
    before.asMember("m", "mo");
    before.asMember("x", "xan");
    before.store.removePeer("a", "x");
    before.store.setPasscode("a", "open sesame");
    before.store.setVisible("a", true);
    before.store.setLocked("a", true);
    expect(JSON.stringify(before.saved())).not.toContain("open sesame");

    const after = managed(JSON.parse(JSON.stringify(before.saved())));
    // A member returns without the passcode; others are held to the controls.
    expect(after.asMember("m", "mo")).toMatchObject({ ok: true });
    expect(after.asMember("n", "newcomer")).toMatchObject({ ok: false, code: "room-locked" });
    expect(after.asMember("x", "xan")).toMatchObject({ ok: false, code: "removed" });
    expect(after.state()).toMatchObject({ name: "Design", locked: true, passcode: true, visible: true, removed: ["pid-xan"] });
    after.asAdmin("a");
    after.store.setLocked("a", false);
    expect(after.asMember("n", "newcomer")).toMatchObject({ ok: false, code: "passcode-required" });
    expect(after.asMember("n", "newcomer", { passcode: "open sesame" })).toMatchObject({ ok: true });
  });

  it("let someone already inside sign in as admin", () => {
    const { store, asMember, state } = managed();
    store.createRoom(ROOM);
    asMember("m", "mo");
    expect(store.claimAdmin("m", "guess")).toBeNull();
    expect(state().owner).toBeNull();
    expect(store.claimAdmin("m", ADMIN)?.code).toBe(ROOM);
    expect(state().owner).toBe("m");
    expect(parseClientMessage({ type: "room-admin", admin: "t" })).toEqual({ type: "room-admin", admin: "t" });
    expect(parseClientMessage({ type: "room-admin" })).toBeNull();
  });

  it("are refused from a damaged file", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "lanchat-rooms-"));
    try {
      for (const rooms of ['{}', '[{"code":"x"}]', '[{"code":"ABC234","visible":1,"locked":false,"members":[],"removed":[],"people":[]}]']) {
        writeFileSync(path.join(dir, "admin.json"), `{"version":1,"rooms":${rooms}}`);
        expect(() => AdminStore.open(dir), rooms).toThrow(AdminStoreError);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("carry the admin token in the join frame", () => {
    const join = { type: "join", room: ROOM, nick: "n", pv: 2 };
    expect(parseClientMessage({ ...join, admin: "abc" })).toMatchObject({ admin: "abc" });
    expect(parseClientMessage({ ...join, admin: "" })).toBeNull();
    expect(parseClientMessage({ ...join, admin: 5 })).toBeNull();
  });
});
