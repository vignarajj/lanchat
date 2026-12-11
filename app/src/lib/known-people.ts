// Who has been in each room, so that People can still list them when they are
// offline. The server names everyone who joined while it has the room; this
// browser keeps what it learns, so the list outlives a server restart.

import { browserStorage, type StorageLike } from "./recent-rooms.ts";

export const PEOPLE_KEY = "lanchat.people.v1";
const ROOMS_MAX = 20;
const PEOPLE_MAX = 30;
/** Pictures are stored as long data URLs; only emoji are worth keeping here. */
const AVATAR_MAX = 16;

export interface KnownPerson {
  profileId: string;
  nick: string;
  avatar: string;
}

export interface RoomSighting {
  /** People connected now whose profile is known. */
  online: KnownPerson[];
  /** Everyone the server says has joined. */
  members: { pid: string; nick: string }[];
  /** Profile ids the owner removed from the room. */
  removed: string[];
  selfId: string;
}

type Rooms = [code: string, people: KnownPerson[]][];

function isPerson(value: unknown): value is KnownPerson {
  const p = value as KnownPerson | null;
  return typeof p?.profileId === "string" && typeof p.nick === "string" && typeof p.avatar === "string";
}

function load(storage: StorageLike | null): Rooms {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(PEOPLE_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry): Rooms =>
      Array.isArray(entry) && typeof entry[0] === "string" && Array.isArray(entry[1])
        ? [[entry[0], entry[1].filter(isPerson)]]
        : [],
    );
  } catch {
    return [];
  }
}

/** Add what is known now to what was remembered, and return everyone. */
export function rememberPeople(
  room: string,
  seen: RoomSighting,
  storage: StorageLike | null = browserStorage(),
): KnownPerson[] {
  const rooms = load(storage);
  const people = new Map((rooms.find(([code]) => code === room)?.[1] ?? []).map((p) => [p.profileId, p]));
  // Re-inserting moves a person to the end, so the cap drops the longest unseen.
  const put = (person: KnownPerson) => {
    people.delete(person.profileId);
    people.set(person.profileId, person);
  };
  for (const { pid, nick } of seen.members) {
    const known = people.get(pid);
    if (known) known.nick = nick;
    else put({ profileId: pid, nick, avatar: "" });
  }
  for (const { profileId, nick, avatar } of seen.online) {
    put({ profileId, nick, avatar: avatar.length <= AVATAR_MAX ? avatar : "" });
  }
  people.delete(seen.selfId);
  for (const pid of seen.removed) people.delete(pid);
  const list = [...people.values()].slice(-PEOPLE_MAX);
  try {
    const rest = rooms.filter(([code]) => code !== room);
    storage?.setItem(PEOPLE_KEY, JSON.stringify([[room, list], ...rest].slice(0, ROOMS_MAX)));
  } catch {
    // The list still shows for this visit.
  }
  return list;
}

/**
 * Those not connected now. A name that is connected is left out, since it is
 * most likely the same person with fresh browser data; so is an older entry
 * under a name already listed.
 */
export function offlinePeople(known: KnownPerson[], online: { profileId?: string; nick: string }[]): KnownPerson[] {
  const ids = new Set(online.map((p) => p.profileId));
  const names = new Set(online.map((p) => p.nick.toLowerCase()));
  const out: KnownPerson[] = [];
  for (const person of [...known].reverse()) {
    const name = person.nick.toLowerCase();
    if (ids.has(person.profileId) || names.has(name)) continue;
    names.add(name);
    out.push(person);
  }
  return out.sort((a, b) => a.nick.localeCompare(b.nick));
}

/** Drop what was remembered about one room, when the room itself is forgotten. */
export function forgetPeople(room: string, storage: StorageLike | null = browserStorage()): void {
  try {
    storage?.setItem(PEOPLE_KEY, JSON.stringify(load(storage).filter(([code]) => code !== room)));
  } catch {
    // It stays until all history is cleared.
  }
}

export function clearKnownPeople(storage: StorageLike | null = browserStorage()): void {
  try {
    storage?.setItem(PEOPLE_KEY, "[]");
  } catch {
    // Nothing to remove.
  }
}
