import { afterEach, describe, expect, it, vi } from "vitest";
import { canNotify, notifyWanted, offerHeadline, setNotifyWanted, timeLeft } from "./offer-alert.ts";

afterEach(() => vi.unstubAllGlobals());

function browser(permission: string) {
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
  vi.stubGlobal(
    "Notification",
    Object.assign(function Notification() {}, { permission, requestPermission: async () => permission }),
  );
}

describe("offer alerts", () => {
  it("counts down in minutes and seconds", () => {
    expect(timeLeft(300_000)).toBe("5:00 left");
    expect(timeLeft(64_200)).toBe("1:05 left");
    expect(timeLeft(1)).toBe("0:01 left");
    expect(timeLeft(-50)).toBe("0:00 left");
  });

  it("names who is sending and how much", () => {
    expect(offerHeadline("Asha", 1)).toBe("Asha wants to send you a file");
    expect(offerHeadline("", 3)).toBe("Someone wants to send you 3 files");
  });

  it("stays off until the browser agrees", async () => {
    browser("denied");
    expect(await setNotifyWanted(true)).toBe(false);
    expect(notifyWanted()).toBe(false);
    browser("granted");
    expect(notifyWanted()).toBe(false);
    expect(await setNotifyWanted(true)).toBe(true);
    expect(notifyWanted()).toBe(true);
    expect(await setNotifyWanted(false)).toBe(false);
    expect(notifyWanted()).toBe(false);
  });

  it("is not offered on phones", () => {
    browser("default");
    expect(canNotify(false)).toBe(true);
    expect(canNotify(true)).toBe(false);
  });
});
