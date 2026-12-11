import { describe, expect, it } from "vitest";
import { clearKnownPeople, forgetPeople, offlinePeople, rememberPeople, type RoomSighting } from "./known-people.ts";

function memory() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

const person = (profileId: string, nick: string, avatar = "") => ({ profileId, nick, avatar });
const seen = (patch: Partial<RoomSighting> = {}): RoomSighting => ({
  online: [], members: [], removed: [], selfId: "me", ...patch,
});

describe("people who have been in a room", () => {
  it("are still known after they leave and after the server forgets", () => {
    const storage = memory();
    rememberPeople("ROOM01", seen({ online: [person("a", "Asha", "🦊")] }), storage);
    const later = rememberPeople("ROOM01", seen(), storage);
    expect(offlinePeople(later, [])).toEqual([person("a", "Asha", "🦊")]);
    expect(rememberPeople("ROOM02", seen(), storage)).toEqual([]);
  });

  it("include those the server names who this browser never met", () => {
    const list = rememberPeople(
      "ROOM01",
      seen({ members: [{ pid: "me", nick: "Me" }, { pid: "b", nick: "Bala" }] }),
      memory(),
    );
    expect(list).toEqual([person("b", "Bala")]);
  });

  it("drop out when the owner removes them", () => {
    const storage = memory();
    rememberPeople("ROOM01", seen({ online: [person("a", "Asha")] }), storage);
    expect(rememberPeople("ROOM01", seen({ removed: ["a"] }), storage)).toEqual([]);
  });

  it("are not listed as offline while connected, or twice under one name", () => {
    const known = [person("old", "Asha"), person("new", "asha"), person("b", "Bala"), person("c", "Chitra")];
    expect(offlinePeople(known, [{ nick: "Bala" }, { profileId: "c", nick: "C." }]).map((p) => p.profileId)).toEqual([
      "new",
    ]);
  });

  it("go when their room is forgotten, and only theirs", () => {
    const storage = memory();
    rememberPeople("ROOM01", seen({ online: [person("a", "Asha")] }), storage);
    rememberPeople("ROOM02", seen({ online: [person("b", "Bala")] }), storage);
    forgetPeople("ROOM01", storage);
    expect(rememberPeople("ROOM01", seen(), storage)).toEqual([]);
    expect(rememberPeople("ROOM02", seen(), storage)).toEqual([person("b", "Bala")]);
  });

  it("keep no large pictures and can be cleared", () => {
    const storage = memory();
    const list = rememberPeople("ROOM01", seen({ online: [person("a", "A", "data:image/png;base64,AAAAAAAAAAAA")] }), storage);
    expect(list[0]!.avatar).toBe("");
    clearKnownPeople(storage);
    expect(rememberPeople("ROOM01", seen(), storage)).toEqual([]);
  });
});
