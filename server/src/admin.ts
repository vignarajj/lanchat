// Admin sign-in (0.9): one 6-digit passcode, stored only as a salted scrypt
// hash. Six digits are only a million guesses, so wrong tries are made slow:
// after a few, each further one doubles the wait.

import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { AdminStore, PasscodeHash } from "./admin-store.ts";
import { validAppName, validFileLimit, validLogo } from "./protocol.ts";

export const ADMIN_PASSCODE_PATTERN = /^\d{6}$/;
/** Wrong tries from one address before it has to wait. */
export const ADMIN_TRIES = 5;
/** Wrong tries from all other computers together before they all have to wait. */
export const ADMIN_TRIES_ALL = 20;
export const ADMIN_WAIT_MS = 60_000;
export const ADMIN_WAIT_MAX_MS = 3_600_000;
export const ADMIN_SESSION_MS = 12 * 3_600_000;
const SESSIONS_MAX = 20;
const ADDRESSES_MAX = 1000;

export type AdminErrorCode = "bad-passcode" | "wrong" | "locked" | "not-set-up" | "already-set-up";

export type AdminResult =
  | { ok: true; token: string }
  | { ok: false; code: AdminErrorCode; message: string; retryAfterMs?: number };

interface Tries {
  fails: number;
  until: number;
  last: number;
}

function derive(passcode: string, salt: Buffer): Buffer {
  return scryptSync(passcode, salt, 32);
}

export function hashAdminPasscode(passcode: string): PasscodeHash {
  const salt = randomBytes(16);
  return { salt: salt.toString("hex"), hash: derive(passcode, salt).toString("hex") };
}

export function checkAdminPasscode(passcode: string, stored: PasscodeHash): boolean {
  const want = Buffer.from(stored.hash, "hex");
  const got = derive(passcode, Buffer.from(stored.salt, "hex"));
  return want.length === got.length && timingSafeEqual(want, got);
}

const badPasscode: AdminResult = { ok: false, code: "bad-passcode", message: "the passcode is 6 digits" };

export class AdminAuth {
  private sessions = new Map<string, number>();
  private tries = new Map<string, Tries>();
  private all: Tries = { fails: 0, until: 0, last: 0 };

  constructor(
    private readonly store: AdminStore,
    private readonly now: () => number = () => Date.now(),
  ) {}

  get isSetUp(): boolean {
    return this.store.data.passcode !== undefined;
  }

  /** What every visitor is shown; absent fields mean the built-in ones. */
  get branding(): { name?: string; logo?: string } {
    const { appName, logo } = this.store.data;
    return { ...(appName !== undefined ? { name: appName } : {}), ...(logo !== undefined ? { logo } : {}) };
  }

  get maxFileBytes(): number | undefined {
    return this.store.data.maxFileBytes;
  }

  /** Null removes the limit. False when the size is not one of the choices. */
  setMaxFileBytes(bytes: unknown): boolean {
    if (bytes !== null && !validFileLimit(bytes)) return false;
    if (bytes === null) delete this.store.data.maxFileBytes;
    else this.store.data.maxFileBytes = bytes;
    this.store.save();
    return true;
  }

  /** Null goes back to the built-in one. False when a value is not allowed. */
  setBranding(change: { name?: unknown; logo?: unknown }): boolean {
    const { name, logo } = change;
    if (name !== undefined && name !== null && !validAppName(name)) return false;
    if (logo !== undefined && logo !== null && !validLogo(logo)) return false;
    if (name === null) delete this.store.data.appName;
    else if (name !== undefined) this.store.data.appName = (name as string).trim();
    if (logo === null) delete this.store.data.logo;
    else if (logo !== undefined) this.store.data.logo = logo as string;
    this.store.save();
    return true;
  }

  /** The first passcode. Who may call this is the caller's business. */
  setup(passcode: string): AdminResult {
    if (this.isSetUp) return { ok: false, code: "already-set-up", message: "an admin passcode is already set" };
    if (!ADMIN_PASSCODE_PATTERN.test(passcode)) return badPasscode;
    this.store.data.passcode = hashAdminPasscode(passcode);
    this.store.save();
    return { ok: true, token: this.open() };
  }

  /**
   * `local` is the server computer: it has the per-address limit but not the
   * overall one, so no one else on the network can lock the admin out.
   */
  login(passcode: string, address: string, local: boolean): AdminResult {
    const checked = this.check(passcode, address, local);
    return checked ?? { ok: true, token: this.open() };
  }

  /** Replace the passcode. Every other signed-in browser is signed out. */
  change(token: string, current: string, next: string, address: string, local: boolean): AdminResult {
    if (!ADMIN_PASSCODE_PATTERN.test(next)) return badPasscode;
    const checked = this.check(current, address, local);
    if (checked) return checked;
    this.store.data.passcode = hashAdminPasscode(next);
    this.store.save();
    const until = this.sessions.get(token);
    this.sessions.clear();
    if (until !== undefined) this.sessions.set(token, until);
    return { ok: true, token };
  }

  verify(token: string | undefined): boolean {
    if (!token) return false;
    const until = this.sessions.get(token);
    if (until === undefined) return false;
    if (until > this.now()) return true;
    this.sessions.delete(token);
    return false;
  }

  logout(token: string): void {
    this.sessions.delete(token);
  }

  private open(): string {
    const token = randomBytes(32).toString("hex");
    this.sessions.set(token, this.now() + ADMIN_SESSION_MS);
    while (this.sessions.size > SESSIONS_MAX) this.sessions.delete(this.sessions.keys().next().value!);
    return token;
  }

  /** Null when the passcode is right; otherwise why not. */
  private check(passcode: string, address: string, local: boolean): AdminResult | null {
    if (!this.isSetUp) return { ok: false, code: "not-set-up", message: "no admin passcode has been set" };
    const now = this.now();
    const mine = this.current(this.tries.get(address), now);
    const all = (this.all = this.current(this.all, now));
    const until = Math.max(mine.until, local ? 0 : all.until);
    if (until > now) {
      return { ok: false, code: "locked", message: "too many wrong passcodes; wait before trying again", retryAfterMs: until - now };
    }
    if (!ADMIN_PASSCODE_PATTERN.test(passcode)) return badPasscode;
    if (checkAdminPasscode(passcode, this.store.data.passcode!)) {
      this.tries.delete(address);
      return null;
    }
    this.tries.delete(address);
    this.tries.set(address, this.failed(mine, ADMIN_TRIES, now));
    if (this.tries.size > ADDRESSES_MAX) this.tries.delete(this.tries.keys().next().value!);
    if (!local) this.all = this.failed(all, ADMIN_TRIES_ALL, now);
    return { ok: false, code: "wrong", message: "wrong passcode" };
  }

  /** Wrong tries are forgotten after a quiet hour. */
  private current(tries: Tries | undefined, now: number): Tries {
    if (!tries || (tries.until <= now && now - tries.last >= ADMIN_WAIT_MAX_MS)) return { fails: 0, until: 0, last: 0 };
    return tries;
  }

  private failed(tries: Tries, free: number, now: number): Tries {
    const fails = tries.fails + 1;
    const over = fails - free;
    const wait = over < 0 ? 0 : Math.min(ADMIN_WAIT_MAX_MS, ADMIN_WAIT_MS * 2 ** Math.min(over, 20));
    return { fails, until: wait ? now + wait : 0, last: now };
  }
}
