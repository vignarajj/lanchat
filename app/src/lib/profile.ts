// Local identity and profile (plan §8 "Identity and navigation").
//
// A random profile id is generated once per browser profile and survives
// nickname/avatar changes, so a rename never creates a new identity. Only
// small metadata lives in localStorage; conversations/messages/files live in
// IndexedDB. No account, no authentication — trusted LAN pilot semantics.

export const PROFILE_KEY = "lanchat.profile.v1";
export const NICK_MAX = 32;
export const AVATAR_MAX_CHARS = 48_000; // ~32 KiB data URL ceiling

export interface Profile {
  id: string;
  nick: string;
  /** Emoji or a sanitized JPEG/PNG data URL. */
  avatar: string;
  createdAt: number;
  updatedAt: number;
}

export type ProfilePatch = Partial<Pick<Profile, "nick" | "avatar">>;

export function validNick(nick: unknown): nick is string {
  return typeof nick === "string" && nick.trim().length > 0 && nick.trim().length <= NICK_MAX;
}

/** Emoji (short, no markup) or a JPEG/PNG data URL within the size cap. */
export function safeAvatar(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.length === 0 || value.length > AVATAR_MAX_CHARS) return false;
  if (value.startsWith("data:")) {
    return /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(value);
  }
  // Emoji / short glyph: no angle brackets, quotes, control chars.
  return !/[<>"'&\u0000-\u001f]/.test(value) && [...value].length <= 8;
}

export function randomId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  // Fallback for non-secure test contexts; still 128 bits of randomness.
  const bytes = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function defaultNick(): string {
  return `op${Math.floor(Math.random() * 90) + 10}`;
}

export function newProfile(now: number = Date.now()): Profile {
  return { id: randomId(), nick: defaultNick(), avatar: "", createdAt: now, updatedAt: now };
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null; // storage denial (private mode / blocked cookies)
  }
}

export function loadProfile(
  storage: StorageLike | null = browserStorage(),
  now: number = Date.now(),
): Profile {
  if (!storage) return newProfile(now);
  try {
    const raw = storage.getItem(PROFILE_KEY);
    if (!raw) return newProfile(now);
    const parsed = JSON.parse(raw) as Partial<Profile>;
    if (
      typeof parsed.id !== "string" ||
      parsed.id.length === 0 ||
      !validNick(parsed.nick) ||
      typeof parsed.createdAt !== "number"
    ) {
      return newProfile(now);
    }
    return {
      id: parsed.id,
      nick: parsed.nick.trim(),
      avatar: safeAvatar(parsed.avatar) ? parsed.avatar : "",
      createdAt: parsed.createdAt,
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : parsed.createdAt,
    };
  } catch {
    return newProfile(now);
  }
}

/**
 * True once a profile has been saved (the user joined or edited it). A fresh
 * profile carries a generated placeholder nick, which the join form should
 * not present as the user's chosen name.
 */
export function profileSaved(storage: StorageLike | null = browserStorage()): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(PROFILE_KEY) !== null;
  } catch {
    return false;
  }
}

export function saveProfile(profile: Profile, storage: StorageLike | null = browserStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(PROFILE_KEY, JSON.stringify(profile));
    return true;
  } catch {
    return false;
  }
}

/** Rename/avatar change keeps the id. Returns the updated profile. */
export function updateProfile(
  profile: Profile,
  patch: ProfilePatch,
  storage: StorageLike | null = browserStorage(),
  now: number = Date.now(),
): Profile {
  const next: Profile = { ...profile, updatedAt: now };
  if (patch.nick !== undefined) {
    if (!validNick(patch.nick)) throw new Error("nickname must be 1–32 characters");
    next.nick = patch.nick.trim();
  }
  if (patch.avatar !== undefined) {
    // Empty means "no avatar": the initial of the nickname is shown.
    if (patch.avatar !== "" && !safeAvatar(patch.avatar)) throw new Error("avatar must be an emoji or JPEG/PNG image");
    next.avatar = patch.avatar;
  }
  saveProfile(next, storage);
  return next;
}