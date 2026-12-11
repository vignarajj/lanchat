// Rooms this browser has been in, newest first, so the join screen can offer
// them again. Kept in localStorage only and cleared with the chat history.
//
// Only the code is needed to rejoin. The room's name and who was there are
// kept so that a person can tell one six-character code from another.

export const RECENT_ROOMS_KEY = "lanchat.recentRooms.v1";
export const RECENT_ROOMS_MAX = 4;
const PEOPLE_MAX = 4;

export interface RecentRoom {
  code: string;
  /** The owner's name for the room, if it had one. */
  name?: string;
  /** Nicks of the others seen there. */
  people: string[];
  at: number;
}

export type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null; // storage denial (private mode / blocked cookies)
  }
}

const text = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 64;

export function loadRecentRooms(storage: StorageLike | null = browserStorage()): RecentRoom[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(RECENT_ROOMS_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    const rooms: RecentRoom[] = [];
    for (const entry of parsed as Partial<RecentRoom>[]) {
      if (typeof entry?.code !== "string" || !/^[A-Z0-9]{6}$/.test(entry.code)) continue;
      if (rooms.some((r) => r.code === entry.code)) continue;
      rooms.push({
        code: entry.code,
        ...(text(entry.name) ? { name: entry.name } : {}),
        people: Array.isArray(entry.people) ? entry.people.filter(text).slice(0, PEOPLE_MAX) : [],
        at: typeof entry.at === "number" && Number.isFinite(entry.at) ? entry.at : 0,
      });
    }
    return rooms.slice(0, RECENT_ROOMS_MAX);
  } catch {
    return [];
  }
}

function save(rooms: RecentRoom[], storage: StorageLike | null): void {
  try {
    storage?.setItem(RECENT_ROOMS_KEY, JSON.stringify(rooms));
  } catch {
    // Full or blocked storage only costs the shortcut.
  }
}

/**
 * Put a room at the top. Someone who is momentarily alone keeps the names
 * remembered from before.
 */
export function rememberRoom(
  room: { code: string; name?: string | null; people: string[] },
  storage: StorageLike | null = browserStorage(),
  now: number = Date.now(),
): RecentRoom[] {
  const rooms = loadRecentRooms(storage);
  const before = rooms.find((r) => r.code === room.code);
  const people = [...new Set(room.people.filter(text))].slice(0, PEOPLE_MAX);
  const entry: RecentRoom = {
    code: room.code,
    ...(text(room.name) ? { name: room.name } : {}),
    people: people.length > 0 ? people : (before?.people ?? []),
    at: now,
  };
  const next = [entry, ...rooms.filter((r) => r.code !== room.code)].slice(0, RECENT_ROOMS_MAX);
  save(next, storage);
  return next;
}

export function forgetRoom(code: string, storage: StorageLike | null = browserStorage()): RecentRoom[] {
  const next = loadRecentRooms(storage).filter((r) => r.code !== code);
  save(next, storage);
  return next;
}

export function clearRecentRooms(storage: StorageLike | null = browserStorage()): void {
  save([], storage);
}

export const CREATED_KEY = "lanchat.created.v1";
const CREATED_MAX = 20;

function createdCodes(storage: StorageLike | null): string[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(CREATED_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((code): code is string => typeof code === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Note that this browser made the room, so that it can say so when it joins:
 * the creator stays the owner, even after the server has restarted.
 */
export function rememberCreated(code: string, storage: StorageLike | null = browserStorage()): void {
  try {
    const next = [code, ...createdCodes(storage).filter((c) => c !== code)].slice(0, CREATED_MAX);
    storage?.setItem(CREATED_KEY, JSON.stringify(next));
  } catch {
    // Without it ownership is only as lasting as the server's memory.
  }
}

export function didCreate(code: string, storage: StorageLike | null = browserStorage()): boolean {
  return createdCodes(storage).includes(code);
}

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago". */
export function timeAgo(at: number, now: number = Date.now()): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}
