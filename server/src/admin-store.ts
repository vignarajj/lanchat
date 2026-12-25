// What the admin sets (0.9), and who holds which name (their PINs, hashed, and
// browsers), kept in one small file on the server. There is no database: this
// file is the whole of the server's lasting state, and deleting it is how an
// admin whose passcode is forgotten starts again.
//
// Messages and files never reach the server, so none are ever in here.

import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PROOF_MAX, validAppName, validFileLimit, validLogo, validNick, validRoomCode, validRoomName } from "./protocol.ts";
import type { Person } from "./people.ts";
import type { SavedRoom } from "./rooms.ts";

export const ADMIN_FILE = "admin.json";

/** A scrypt hash of the admin passcode with its own salt, both as hex. */
export interface PasscodeHash {
  salt: string;
  hash: string;
}

export interface AdminData {
  version: 1;
  passcode?: PasscodeHash;
  rooms?: SavedRoom[];
  /** People with a PIN. An older server drops this at its next save. */
  people?: Person[];
  /** Absent means the built-in name and logo. */
  appName?: string;
  logo?: string;
  /** Largest file anyone may send; absent means no limit of the admin's. */
  maxFileBytes?: number;
}

export class AdminStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdminStoreError";
  }
}

const hex = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{16,256}$/.test(value);

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === "string");

function savedRoom(value: unknown): SavedRoom {
  const room = value as SavedRoom;
  const ok =
    !!room &&
    validRoomCode(room.code) &&
    (room.name === undefined || validRoomName(room.name)) &&
    typeof room.visible === "boolean" &&
    typeof room.locked === "boolean" &&
    (room.passcodeHash === undefined || hex(room.passcodeHash)) &&
    strings(room.members) &&
    strings(room.removed) &&
    Array.isArray(room.people) &&
    room.people.every((entry) => strings(entry) && entry.length === 2);
  if (!ok) throw new AdminStoreError("a saved room is damaged");
  return room;
}

const short = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= PROOF_MAX;

function savedPerson(value: unknown): Person {
  const person = value as Person;
  const ok =
    !!person &&
    validNick(person.name) &&
    hex(person.pin?.salt) &&
    hex(person.pin?.hash) &&
    Array.isArray(person.devices) &&
    person.devices.every((d) => !!d && short(d.pid) && short(d.key) && Number.isFinite(d.seen));
  if (!ok) throw new AdminStoreError("a saved person is damaged");
  return {
    name: person.name,
    pin: { salt: person.pin.salt, hash: person.pin.hash },
    devices: person.devices.map(({ pid, key, seen }) => ({ pid, key, seen })),
  };
}

/** The stored data, or an error naming what is wrong with it. */
export function parseAdminData(text: string): AdminData {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new AdminStoreError("it is not valid JSON");
  }
  if (!raw || typeof raw !== "object" || (raw as AdminData).version !== 1) {
    throw new AdminStoreError("it is not a version 1 admin file");
  }
  const { passcode } = raw as AdminData;
  if (passcode !== undefined && (!hex(passcode?.salt) || !hex(passcode?.hash))) {
    throw new AdminStoreError("the passcode entry is damaged");
  }
  const { rooms } = raw as AdminData;
  if (rooms !== undefined && !Array.isArray(rooms)) throw new AdminStoreError("the room list is damaged");
  const { people } = raw as AdminData;
  if (people !== undefined && !Array.isArray(people)) throw new AdminStoreError("the list of people is damaged");
  const { appName, logo } = raw as AdminData;
  if (appName !== undefined && !validAppName(appName)) throw new AdminStoreError("the app name is damaged");
  if (logo !== undefined && !validLogo(logo)) throw new AdminStoreError("the logo is damaged");
  const { maxFileBytes } = raw as AdminData;
  if (maxFileBytes !== undefined && !validFileLimit(maxFileBytes)) throw new AdminStoreError("the file size limit is damaged");
  return {
    version: 1,
    ...(passcode ? { passcode: { salt: passcode.salt, hash: passcode.hash } } : {}),
    ...(rooms ? { rooms: rooms.map(savedRoom) } : {}),
    ...(people ? { people: people.map(savedPerson) } : {}),
    ...(appName !== undefined ? { appName } : {}),
    ...(logo !== undefined ? { logo } : {}),
    ...(maxFileBytes !== undefined ? { maxFileBytes } : {}),
  };
}

export class AdminStore {
  private written = "";

  private constructor(
    /** Null keeps everything in memory (tests). */
    readonly file: string | null,
    public data: AdminData,
  ) {}

  static memory(): AdminStore {
    return new AdminStore(null, { version: 1 });
  }

  /**
   * Read `dir`/admin.json; a missing file is a fresh server. A damaged one
   * throws, so that a server never starts blank over what it could not read.
   */
  static open(dir: string): AdminStore {
    const file = path.join(dir, ADMIN_FILE);
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return new AdminStore(file, { version: 1 });
      throw new AdminStoreError(`${file} cannot be read: ${(error as Error).message}`);
    }
    try {
      const store = new AdminStore(file, parseAdminData(text));
      store.written = JSON.stringify(store.data);
      return store;
    } catch (error) {
      throw new AdminStoreError(`${file} cannot be used: ${(error as Error).message}`);
    }
  }

  /** Write the data if it changed: a temporary file first, then renamed over. */
  save(): void {
    const next = JSON.stringify(this.data);
    if (!this.file || next === this.written) return;
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temp = `${this.file}.tmp`;
    writeFileSync(temp, `${next}\n`, { mode: 0o600 });
    chmodSync(temp, 0o600); // an old temporary file keeps its own mode
    renameSync(temp, this.file);
    this.written = next;
  }

  /** Forget everything, on disk too. */
  reset(): void {
    this.data = { version: 1 };
    this.written = "";
    if (this.file) rmSync(this.file, { force: true });
  }
}
