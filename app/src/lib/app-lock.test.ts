import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadLockMinutes, saveLockMinutes, watchForLock } from "./app-lock.ts";

const MINUTE = 60_000;
let saved: Map<string, string>;
let page: EventTarget;

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000_000_000 });
  saved = new Map();
  page = new EventTarget();
  vi.stubGlobal("window", page);
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function watch(options: { minutes?: number; busy?: () => boolean } = {}) {
  const lock = vi.fn();
  const stop = watchForLock({ minutes: () => options.minutes ?? 5, busy: options.busy ?? (() => false), lock });
  return { lock, stop };
}

describe("locking when not used", () => {
  it("locks after the time set, and use puts it off", () => {
    const { lock, stop } = watch();
    vi.advanceTimersByTime(4 * MINUTE);
    page.dispatchEvent(new Event("keydown"));
    vi.advanceTimersByTime(4 * MINUTE);
    expect(lock).not.toHaveBeenCalled();
    vi.advanceTimersByTime(MINUTE + 5_000);
    expect(lock).toHaveBeenCalled();
    stop();
  });

  it("locks on the first touch after sleep, when no timer has run", () => {
    const { lock, stop } = watch();
    vi.setSystemTime(Date.now() + 60 * MINUTE);
    page.dispatchEvent(new Event("pointerdown"));
    expect(lock).toHaveBeenCalledTimes(1);
    stop();
  });

  it("counts use in another tab, but not a time from the future", () => {
    const { lock, stop } = watch();
    vi.advanceTimersByTime(4 * MINUTE);
    saved.set("lanchat.lock.active", String(Date.now()));
    vi.advanceTimersByTime(4 * MINUTE);
    expect(lock).not.toHaveBeenCalled();
    saved.set("lanchat.lock.active", String(Date.now() + 1000 * MINUTE));
    vi.advanceTimersByTime(2 * MINUTE);
    expect(lock).toHaveBeenCalled();
    stop();
  });

  it("waits for a transfer, and never locks when set to never", () => {
    let busy = true;
    const waiting = watch({ busy: () => busy });
    const never = watch({ minutes: 0 });
    vi.advanceTimersByTime(30 * MINUTE);
    expect(waiting.lock).not.toHaveBeenCalled();
    busy = false;
    vi.advanceTimersByTime(5_000);
    expect(waiting.lock).toHaveBeenCalled();
    expect(never.lock).not.toHaveBeenCalled();
    waiting.stop();
    never.stop();
  });

  it("keeps the choice, and ignores one it does not offer", () => {
    expect(loadLockMinutes()).toBe(15);
    saveLockMinutes(0);
    expect(loadLockMinutes()).toBe(0);
    saved.set("lanchat.lock.minutes", "99999");
    expect(loadLockMinutes()).toBe(15);
  });
});
