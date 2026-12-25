// Who is who (docs/REJOIN_PIN_SPEC.md). A person is a name, one 6-digit PIN and the browsers they use;
// a browser is its profile id and device key. A browser the server knows is that person. Any other has
// to give the PIN before it can use their name or their profile id.
//
// PINs are stored only as salted scrypt hashes, and wrong tries are limited, per person and per address.

import { createPublicKey, verify } from "node:crypto";
import { checkAdminPasscode as checkPin, hashAdminPasscode as hashPin } from "./admin.ts";
import type { PasscodeHash } from "./admin-store.ts";
import {
  DEVICES_PER_PERSON,
  PEOPLE_CAPACITY,
  PIN_ATTEMPTS,
  PIN_ATTEMPTS_PER_ADDRESS,
  PIN_WINDOW_MS,
} from "./protocol.ts";

/** Addresses whose wrong tries are remembered; the longest quiet one goes first. */
const ADDRESSES_MAX = 1000;

export interface Device {
  pid: string;
  /** Raw P-256 public key, base64. */
  key: string;
  /** When it last joined. */
  seen: number;
}

export interface Person {
  /** The name they last joined under. */
  name: string;
  pin: PasscodeHash;
  devices: Device[];
}

/** True when `signature` is `key`'s over `text`, as a browser's Web Crypto makes them. */
export function verifyProof(key: string, signature: string, text: string): boolean {
  try {
    const raw = Buffer.from(key, "base64");
    if (raw.length !== 65 || raw[0] !== 4 || raw.toString("base64") !== key) return false;
    const publicKey = createPublicKey({
      key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url") },
      format: "jwk",
    });
    return verify("sha256", Buffer.from(text, "utf8"), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64"));
  } catch {
    return false;
  }
}

interface Tries {
  /** Times of wrong PINs inside the window. */
  times: number[];
  /** Refused until then. */
  until: number;
}

export type PinCheck =
  | { ok: true; person: Person }
  | { ok: false; code: "pin-required" | "pin-wrong" | "pin-locked-out"; message: string };

const LOCKED_OUT: PinCheck = { ok: false, code: "pin-locked-out", message: "too many wrong PINs; wait 15 minutes" };

export class People {
  private list: Person[];
  private failedPerson = new WeakMap<Person, Tries>();
  private failedAddress = new Map<string, Tries>();

  constructor(
    saved: readonly Person[] = [],
    private readonly now: () => number = () => Date.now(),
    private readonly persist: (people: Person[]) => void = () => {},
    private readonly capacity = PEOPLE_CAPACITY,
  ) {
    this.list = saved.map((p) => ({ name: p.name, pin: { ...p.pin }, devices: p.devices.map((d) => ({ ...d })) }));
  }

  save(): void {
    this.persist(this.list);
  }

  all(): readonly Person[] {
    return this.list;
  }

  get full(): boolean {
    return this.list.length >= this.capacity;
  }

  /** The person this browser belongs to: its profile id and its key both match. */
  known(pid: string, key: string): Person | undefined {
    return this.list.find((p) => p.devices.some((d) => d.pid === pid && d.key === key));
  }

  /** The person a profile id belongs to, whichever browser is asking. */
  ofPid(pid: string): Person | undefined {
    return this.list.find((p) => p.devices.some((d) => d.pid === pid));
  }

  /** Try `pin` against these people: the first it opens, or why not. Wrong tries count against all of them. */
  check(candidates: readonly Person[], pin: string | undefined, address: string): PinCheck {
    const now = this.now();
    const locked = (tries: Tries | undefined): boolean => tries !== undefined && tries.until > now;
    const open = candidates.filter((p) => !locked(this.failedPerson.get(p)));
    if (locked(this.failedAddress.get(address)) || open.length === 0) return LOCKED_OUT;
    if (pin === undefined) return { ok: false, code: "pin-required", message: "that name has a PIN" };
    const person = open.find((p) => checkPin(pin, p.pin));
    if (person) return { ok: true, person };
    for (const p of open) this.failedPerson.set(p, this.failed(this.failedPerson.get(p), PIN_ATTEMPTS, now));
    const mine = this.failed(this.failedAddress.get(address), PIN_ATTEMPTS_PER_ADDRESS, now);
    this.failedAddress.delete(address);
    this.failedAddress.set(address, mine);
    if (this.failedAddress.size > ADDRESSES_MAX) this.failedAddress.delete(this.failedAddress.keys().next().value!);
    return { ok: false, code: "pin-wrong", message: "wrong PIN" };
  }

  private failed(tries: Tries | undefined, allowed: number, now: number): Tries {
    const times = [...(tries?.times ?? []).filter((t) => now - t < PIN_WINDOW_MS), now];
    return { times, until: times.length >= allowed ? now + PIN_WINDOW_MS : 0 };
  }

  /** A new person with this one browser, which stops being anyone else's. */
  create(name: string, pin: string, pid: string, key: string): Person {
    const person: Person = { name, pin: hashPin(pin), devices: [] };
    this.list.push(person);
    this.attach(person, name, pid, key);
    return person;
  }

  /**
   * This browser joined as this person. A profile id and a device key each belong to one person at a time:
   * whoever else held either loses that browser, and a person left with none is gone.
   */
  attach(person: Person, name: string, pid: string, key: string): void {
    for (const other of this.list) {
      if (other === person) continue;
      other.devices = other.devices.filter((d) => d.pid !== pid && d.key !== key);
    }
    this.list = this.list.filter((p) => p === person || p.devices.length > 0);
    person.name = name;
    person.devices = person.devices.filter((d) => d.key !== key || d.pid !== pid);
    person.devices.push({ pid, key, seen: this.now() });
    if (person.devices.length > DEVICES_PER_PERSON) {
      person.devices.sort((a, b) => a.seen - b.seen);
      person.devices = person.devices.slice(-DEVICES_PER_PERSON);
    }
  }

  changePin(person: Person, pin: string, newPin: string, address: string): "ok" | "pin-wrong" | "pin-locked-out" {
    const checked = this.check([person], pin, address);
    if (!checked.ok) return checked.code === "pin-locked-out" ? "pin-locked-out" : "pin-wrong";
    person.pin = hashPin(newPin);
    this.save();
    return "ok";
  }

  /** Forget these people: their PINs and browsers. */
  remove(gone: ReadonlySet<Person>): void {
    this.list = this.list.filter((p) => !gone.has(p));
    this.save();
  }
}
