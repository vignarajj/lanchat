// When to lock. Locking reloads the page: that is the one way to be sure no key or
// message is left in it, and the app then asks for the passphrase before opening anything.

const MINUTES_KEY = "lanchat.lock.minutes";
const ACTIVE_KEY = "lanchat.lock.active";
const CHANNEL = "lanchat-lock";
export const LOCK_MINUTES = [1, 5, 15, 60, 0] as const;
const DEFAULT_MINUTES = 15;
/** Use in one tab keeps the others open; noting it this often is enough. */
const NOTE_EVERY_MS = 5_000;

/** Minutes without use before locking; 0 is never. */
export function loadLockMinutes(store: Pick<Storage, "getItem"> = localStorage): number {
  try {
    const saved = store.getItem(MINUTES_KEY);
    const minutes = saved === null ? DEFAULT_MINUTES : Number(saved);
    return (LOCK_MINUTES as readonly number[]).includes(minutes) ? minutes : DEFAULT_MINUTES;
  } catch {
    return DEFAULT_MINUTES;
  }
}

export function saveLockMinutes(minutes: number, store: Pick<Storage, "setItem"> = localStorage): void {
  store.setItem(MINUTES_KEY, String(minutes));
}

/** Work that must reach storage before the page goes away, such as a note being typed. */
const savers = new Set<() => Promise<void>>();
export function beforeLock(save: () => Promise<void>): () => void {
  savers.add(save);
  return () => savers.delete(save);
}

export async function saveBeforeLock(): Promise<void> {
  await Promise.allSettled([...savers].map((save) => save()));
}

type TabMessage = "lock" | "changed";

/** Tell the other tabs: lock now, or the lock was turned on, off or changed here. */
export function tellOtherTabs(message: TabMessage): void {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(message);
  channel.close();
}

/** Listens in every tab, also one that opened before there was a lock and so is not watching for it. */
export function hearOtherTabs(heard: (message: TabMessage) => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event) => heard(event.data === "lock" ? "lock" : "changed");
  return () => channel.close();
}

/**
 * Calls `lock` after a while without use. Goes by the clock, not a
 * timer's length: a sleeping computer or phone stops timers. `busy` puts it off, for a
 * transfer that is running.
 */
export function watchForLock(options: { minutes: () => number; busy: () => boolean; lock: () => void }): () => void {
  let active = Date.now();
  let noted = 0;
  const note = (now: number): void => {
    active = now;
    if (now - noted < NOTE_EVERY_MS) return;
    noted = now;
    try {
      localStorage.setItem(ACTIVE_KEY, String(now));
    } catch {
      // This tab still knows.
    }
  };
  const lastUse = (): number => {
    let elsewhere = 0;
    try {
      elsewhere = Number(localStorage.getItem(ACTIVE_KEY)) || 0;
    } catch {
      // Only this tab counts, then.
    }
    // A time from the future (the clock was put back) would hold the lock off.
    return Math.max(active, elsewhere <= Date.now() ? elsewhere : 0);
  };
  const due = (): boolean => {
    const minutes = options.minutes();
    return minutes > 0 && Date.now() - lastUse() >= minutes * 60_000 && !options.busy();
  };
  const check = (): boolean => {
    if (!due()) return false;
    options.lock();
    return true;
  };
  // Checked first: the click that wakes a computer must not count as use and keep it open.
  const used = (): void => {
    if (!check()) note(Date.now());
  };
  const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
  for (const name of events) window.addEventListener(name, used, { capture: true, passive: true });
  const shown = (): void => {
    if (document.visibilityState === "visible") check();
  };
  document.addEventListener("visibilitychange", shown);
  const timer = setInterval(check, 5_000);
  note(Date.now());
  return () => {
    for (const name of events) window.removeEventListener(name, used, { capture: true });
    document.removeEventListener("visibilitychange", shown);
    clearInterval(timer);
  };
}
