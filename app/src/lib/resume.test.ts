import { describe, expect, it } from "vitest";
import { RESUME_KEY, clearResume, loadResume, saveResume, type Resume } from "./resume.ts";

function memory(initial?: string) {
  const values = new Map<string, string>(initial === undefined ? [] : [[RESUME_KEY, initial]]);
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

const room: Resume = { url: "wss://lan:8443", room: "ABC234", tab: "people", chat: "c1", chatOpen: true, pinned: "Standup at 10" };

describe("resume after a reload", () => {
  it("keeps the room and the open screen until cleared", () => {
    const storage = memory();
    expect(loadResume(storage)).toBeNull();
    saveResume(room, storage);
    expect(loadResume(storage)).toEqual(room);
    clearResume(storage);
    expect(loadResume(storage)).toBeNull();
  });

  it("never holds a passcode", () => {
    const storage = memory();
    saveResume(room, storage);
    expect(storage.getItem(RESUME_KEY)).not.toMatch(/passcode/i);
  });

  it("ignores stored data it cannot use", () => {
    expect(loadResume(memory("nonsense"))).toBeNull();
    expect(loadResume(memory('{"url":"wss://lan","room":"no"}'))).toBeNull();
    expect(loadResume(memory('{"room":"ABC234"}'))).toBeNull();
    expect(loadResume(memory('{"url":"wss://lan","room":"ABC234","tab":"x","chat":5}'))).toEqual({
      url: "wss://lan",
      room: "ABC234",
      tab: "chats",
      chat: null,
      chatOpen: false,
      pinned: "",
    });
    expect(loadResume(null)).toBeNull();
  });
});
