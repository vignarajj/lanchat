import { describe, expect, it } from "vitest";
import {
  RECENT_ROOMS_KEY,
  RECENT_ROOMS_MAX,
  clearRecentRooms,
  forgetRoom,
  loadRecentRooms,
  rememberRoom,
  timeAgo,
} from "./recent-rooms.ts";

function memory(initial?: string) {
  const values = new Map<string, string>(initial === undefined ? [] : [[RECENT_ROOMS_KEY, initial]]);
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

describe("recent rooms", () => {
  it("lists the newest first, once each, up to the limit", () => {
    const storage = memory();
    const codes = ["AAAAAA", "BBBBBB", "CCCCCC", "DDDDDD", "EEEEEE"];
    codes.forEach((code, i) => rememberRoom({ code, people: [] }, storage, i));
    rememberRoom({ code: "CCCCCC", people: [] }, storage, 9);
    const listed = loadRecentRooms(storage).map((r) => r.code);
    expect(listed).toHaveLength(RECENT_ROOMS_MAX);
    expect(listed).toEqual(["CCCCCC", "EEEEEE", "DDDDDD", "BBBBBB"]);
  });

  it("keeps the names seen before when the person is alone again", () => {
    const storage = memory();
    rememberRoom({ code: "AAAAAA", name: "Design", people: ["Ana", "Ana", "Ben"] }, storage, 1);
    const [room] = rememberRoom({ code: "AAAAAA", name: null, people: [] }, storage, 2);
    expect(room).toEqual({ code: "AAAAAA", people: ["Ana", "Ben"], at: 2 });
  });

  it("forgets one room, or all of them", () => {
    const storage = memory();
    rememberRoom({ code: "AAAAAA", people: [] }, storage, 1);
    rememberRoom({ code: "BBBBBB", people: [] }, storage, 2);
    expect(forgetRoom("BBBBBB", storage).map((r) => r.code)).toEqual(["AAAAAA"]);
    clearRecentRooms(storage);
    expect(loadRecentRooms(storage)).toEqual([]);
  });

  it("ignores stored data it cannot use", () => {
    expect(loadRecentRooms(memory("not json"))).toEqual([]);
    expect(loadRecentRooms(memory('{"code":"AAAAAA"}'))).toEqual([]);
    expect(loadRecentRooms(memory('[null,{"code":"bad"},{"code":"AAAAAA","people":[1,"Ana"]}]'))).toEqual([
      { code: "AAAAAA", people: ["Ana"], at: 0 },
    ]);
    expect(loadRecentRooms(null)).toEqual([]);
  });

  it("says how long ago", () => {
    const now = 10 * 86_400_000;
    expect(timeAgo(now - 20_000, now)).toBe("just now");
    expect(timeAgo(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(timeAgo(now - 3 * 3_600_000, now)).toBe("3 h ago");
    expect(timeAgo(now - 30 * 3_600_000, now)).toBe("yesterday");
    expect(timeAgo(now - 4 * 86_400_000, now)).toBe("4 days ago");
  });
});
