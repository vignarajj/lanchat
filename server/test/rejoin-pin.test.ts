// The rejoin PIN (docs/REJOIN_PIN_SPEC.md): every row of its "today and after" table, the attempt
// limits, the device cap, saving and loading, and the challenge and signature over real sockets.

import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RoomStore, type JoinResult } from "../src/rooms.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { AdminStore, AdminStoreError, parseAdminData } from "../src/admin-store.ts";
import { AdminAuth } from "../src/admin.ts";
import { People, verifyProof } from "../src/people.ts";
import {
  DEVICES_PER_PERSON,
  PIN_ATTEMPTS,
  PIN_ATTEMPTS_PER_ADDRESS,
  PIN_WINDOW_MS,
  PROTOCOL_VERSION,
  joinProofText,
  parseClientMessage,
} from "../src/protocol.ts";
import { challengeOf, device, deviceOf, signed, type Device } from "./browser.ts";

const ROOM = "PIN234";
const PIN = "482913";
const WRONG = "000000";

/** A store whose people are kept in `file`, as serve.ts keeps them, on a clock the test moves. */
function server(dir?: string) {
  let now = 1_000_000;
  const admin = dir ? AdminStore.open(dir) : AdminStore.memory();
  const make = () => {
    const store = new RoomStore(() => now);
    store.manage({
      rooms: admin.data.rooms ?? [],
      people: admin.data.people ?? [],
      isAdmin: (token) => token === "boss",
      save: (rooms) => {
        admin.data.rooms = rooms;
        admin.save();
      },
      savePeople: (people) => {
        admin.data.people = people;
        admin.save();
      },
    });
    return store;
  };
  const store = make();
  store.createRoom(ROOM);
  return { store, admin, restart: make, pass: (ms: number) => (now += ms) };
}

interface Who {
  pid: string;
  nick: string;
  key: string;
}
const who = (nick: string, pid = `pid-${nick.toLowerCase()}`, key = `key-${pid}`): Who => ({ pid, nick, key });

let seat = 0;
/** One join, as the server layer makes it once the signature has checked out. */
function join(
  store: RoomStore,
  person: Who,
  extra: { pin?: string; newPin?: string; address?: string; device?: string; code?: string; passcode?: string; adminToken?: string; admit?: string } = {},
): JoinResult & { id: string } {
  const id = `s${seat++}`;
  const { pin, newPin, code = ROOM, ...options } = extra;
  const identity = { key: person.key, ...(pin ? { pin } : {}), ...(newPin ? { newPin } : {}) };
  return { ...store.join(code, id, person.nick, person.pid, { ...options, identity }), id };
}

const code = (result: JoinResult): string => (result.ok ? "joined" : result.code);
const here = (store: RoomStore) => [...store.roomOf(ROOM)!.peers.values()].map((p) => `${p.nick}:${p.pid}`);

describe("who gets in", () => {
  it("asks a free name to choose a PIN, and makes no person until the join succeeds", () => {
    const { store, admin } = server();
    expect(code(join(store, who("Ana")))).toBe("pin-setup");
    expect(admin.data.people).toBeUndefined();
    store.updateRoom(ROOM, { passcode: "letmein" });
    expect(code(join(store, who("Ana"), { newPin: PIN }))).toBe("passcode-required");
    expect(store.adminPeople()).toEqual([]);
    expect(code(join(store, who("Ana"), { newPin: PIN, passcode: "letmein" }))).toBe("joined");
    expect(store.adminPeople()).toMatchObject([{ name: "Ana", browsers: 1 }]);
  });

  it("lets the same browser reload with no prompt", () => {
    const { store } = server();
    const first = join(store, who("Ana"), { newPin: PIN });
    store.remove(first.id);
    expect(code(join(store, who("Ana")))).toBe("joined");
  });

  it("asks another browser for the PIN once, then none, and closes the old session", () => {
    const { store } = server();
    const laptop = who("Ana");
    const phone = who("Ana", "pid-phone");
    const first = join(store, laptop, { newPin: PIN, device: "10.0.0.5" });
    expect(code(join(store, phone, { device: "10.0.0.5" }))).toBe("pin-required");
    // A wrong PIN says so, rather than that the address is in use, and closes nothing.
    expect(code(join(store, phone, { pin: WRONG, device: "10.0.0.5" }))).toBe("pin-wrong");
    expect(here(store)).toEqual(["Ana:pid-ana"]);
    const second = join(store, phone, { pin: PIN, device: "10.0.0.5" });
    expect(second).toMatchObject({ ok: true, takeover: { evictedIds: [first.id] } });
    expect(here(store)).toEqual(["Ana:pid-phone"]);
    // Known now: no PIN, and it takes the seat back.
    expect(code(join(store, laptop, { device: "10.0.0.5" }))).toBe("joined");
    expect(here(store)).toEqual(["Ana:pid-ana"]);
  });

  it("still refuses a different person from the same address", () => {
    const { store } = server();
    join(store, who("Ana"), { newPin: PIN, device: "10.0.0.5" });
    expect(code(join(store, who("Ben"), { newPin: PIN, device: "10.0.0.5" }))).toBe("address-in-use");
    // And is not asked to choose a PIN for a join that would be refused.
    expect(code(join(store, who("Ben"), { device: "10.0.0.5" }))).toBe("address-in-use");
  });

  it("asks anyone who takes the name of a person who is offline for their PIN", () => {
    const { store } = server();
    const first = join(store, who("Ana"), { newPin: PIN });
    store.remove(first.id);
    const stranger = who("ANA", "pid-mallory");
    expect(code(join(store, stranger))).toBe("pin-required");
    expect(code(join(store, stranger, { newPin: WRONG }))).toBe("pin-required");
  });

  it("refuses someone else's profile id without their key or PIN, and closes no session", () => {
    const { store } = server();
    join(store, who("Ana"), { newPin: PIN });
    join(store, who("Ben"), { newPin: PIN });
    const forged = who("Ana", "pid-ana", "key-mallory");
    expect(code(join(store, forged))).toBe("pin-required");
    expect(code(join(store, forged, { newPin: WRONG }))).toBe("pin-required");
    // A free name does not help, and nor does another person's name with one's own PIN.
    expect(code(join(store, { ...forged, nick: "Zed" }, { newPin: WRONG }))).toBe("pin-required");
    expect(code(join(store, { ...forged, nick: "Ben" }, { pin: PIN }))).toBe("nick-taken");
    expect(here(store)).toEqual(["Ana:pid-ana", "Ben:pid-ben"]);
  });

  it("asks a browser whose site data was cleared for the PIN", () => {
    const { store } = server();
    const first = join(store, who("Ana"), { newPin: PIN });
    store.remove(first.id);
    expect(code(join(store, who("Ana", "pid-new")))).toBe("pin-required");
    expect(code(join(store, who("Ana", "pid-new"), { pin: PIN }))).toBe("joined");
    expect(store.adminPeople()).toMatchObject([{ name: "Ana", browsers: 2 }]);
  });

  it("lets a restored or moved history back in with the PIN, and drops the profile id it had before", () => {
    const { store } = server();
    join(store, who("Ana"), { newPin: PIN });
    // The new device joins under any name to receive the history, then reloads as the old profile.
    join(store, who("Spare", "pid-new", "key-new"), { newPin: WRONG });
    const moved = who("Ana", "pid-ana", "key-new");
    expect(code(join(store, moved))).toBe("pin-required");
    expect(code(join(store, moved, { pin: PIN }))).toBe("joined");
    expect(store.adminPeople()).toMatchObject([{ name: "Ana", browsers: 2 }]);
  });

  it("gathers a browser that chose its own PIN elsewhere once it gives the right one", () => {
    const { store } = server();
    store.createRoom("OTHER2");
    join(store, who("Ana"), { newPin: PIN });
    const phone = who("Ana", "pid-phone");
    expect(code(join(store, phone, { newPin: WRONG, code: "OTHER2" }))).toBe("joined");
    expect(code(join(store, phone))).toBe("pin-required");
    expect(code(join(store, phone, { pin: PIN }))).toBe("joined");
    expect(store.adminPeople()).toMatchObject([{ name: "Ana", browsers: 2 }]);
  });

  it("lets a person rename to a free name but not to someone else's", () => {
    const { store } = server();
    join(store, who("Ana"), { newPin: PIN });
    join(store, who("Ben"), { newPin: WRONG });
    expect(code(join(store, { ...who("Ana"), nick: "Ben" }))).toBe("pin-required");
    expect(code(join(store, { ...who("Ana"), nick: "Annie" }))).toBe("joined");
    // The room no longer remembers anyone as "Ana".
    expect(code(join(store, who("Ana", "pid-other"), { newPin: PIN }))).toBe("joined");
  });

  it("frees a name the room has forgotten", () => {
    const { store } = server();
    const first = join(store, who("Ana"), { newPin: PIN });
    store.remove(first.id);
    for (let i = 0; i < 50; i++) store.remove(join(store, who(`Guest${i}`), { newPin: PIN }).id);
    expect(code(join(store, who("Ana", "pid-other"), { newPin: WRONG }))).toBe("joined");
  });
});

describe("locked, passcode and removed", () => {
  it("counts a person on a new browser as the member they were", () => {
    const { store } = server();
    const first = join(store, who("Ana"), { newPin: PIN });
    store.remove(first.id);
    store.updateRoom(ROOM, { locked: true, passcode: "letmein" });
    expect(code(join(store, who("Zed"), { newPin: PIN }))).toBe("room-locked");
    expect(code(join(store, who("Ana", "pid-phone"), { pin: PIN }))).toBe("joined");
  });

  it("keeps a removed person out of every browser of theirs", () => {
    const { store } = server();
    const boss = join(store, who("Boss"), { newPin: PIN, adminToken: "boss" });
    const laptop = who("Ana");
    const phone = who("Ana", "pid-phone");
    store.remove(join(store, laptop, { newPin: PIN }).id);
    const second = join(store, phone, { pin: PIN });
    expect(store.removePeer(boss.id, second.id).ok).toBe(true);
    expect(code(join(store, phone))).toBe("removed");
    expect(code(join(store, laptop))).toBe("removed");
    expect(code(join(store, { ...laptop, nick: "Other" }))).toBe("removed");
    // A browser added to them later, in another room, is one of theirs too.
    store.createRoom("OTHER2");
    const third = who("Ana", "pid-third");
    store.remove(join(store, who("Ana"), { code: "OTHER2" }).id);
    expect(code(join(store, third, { code: "OTHER2", pin: PIN }))).toBe("joined");
    expect(code(join(store, third))).toBe("removed");
  });

  it("does not let a removed member back in with another member's profile id", () => {
    const { store } = server();
    const boss = join(store, who("Boss"), { newPin: PIN, adminToken: "boss" });
    join(store, who("Ana"), { newPin: PIN });
    const mallory = join(store, who("Mallory"), { newPin: WRONG });
    store.removePeer(boss.id, mallory.id);
    const forged: Who = { nick: "Mallory", pid: "pid-ana", key: "key-pid-mallory" };
    expect(code(join(store, forged))).toBe("pin-required");
    expect(code(join(store, forged, { pin: WRONG }))).toBe("pin-wrong");
    expect(here(store)).toContain("Ana:pid-ana");
  });
});

describe("asking to join", () => {
  it("takes the PIN for a reserved name before the members are asked, and keeps removed people out", () => {
    const { store } = server();
    const boss = join(store, who("Boss"), { newPin: PIN, adminToken: "boss" });
    const ana = join(store, who("Ana"), { newPin: PIN });
    store.remove(ana.id);
    store.updateRoom(ROOM, { visible: true });
    const listing = store.listing()[0]!.id;
    const ask = (person: Who, pin?: string) =>
      store.requestJoin(listing, `r${seat++}`, person.nick, person.pid, `10.1.0.${seat}`, { key: person.key, ...(pin ? { pin } : {}) });
    const phone = who("Ana", "pid-phone");
    expect(ask(phone)).toMatchObject({ ok: false, code: "pin-required" });
    expect(ask(phone, WRONG)).toMatchObject({ ok: false, code: "pin-wrong" });
    const asked = ask(phone, PIN);
    expect(asked).toMatchObject({ ok: true });
    // Approved, then joined with the same PIN: the approval is still good.
    if (!asked.ok) throw new Error(asked.code);
    const decided = store.decide(boss.id, asked.request.id, true);
    expect(decided).toMatchObject({ ok: true });
    expect(code(join(store, phone, { pin: PIN, ...(decided.ok && decided.token ? { admit: decided.token } : {}) }))).toBe("joined");
    expect(store.removePeer(boss.id, [...store.roomOf(ROOM)!.peers.values()].at(-1)!.id).ok).toBe(true);
    // Ana's first browser is still theirs, so it cannot ask its way back.
    expect(ask(who("Ana", "pid-ana"), PIN)).toMatchObject({ ok: false, code: "removed" });
  });
});

describe("attempt limits", () => {
  it("locks a person after five wrong tries, even for the right PIN, but never a known browser", () => {
    const { store, pass } = server();
    store.remove(join(store, who("Ana"), { newPin: PIN }).id);
    const phone = who("Ana", "pid-phone");
    for (let i = 0; i < PIN_ATTEMPTS; i++) expect(code(join(store, phone, { pin: WRONG, address: `a${i}` }))).toBe("pin-wrong");
    expect(code(join(store, phone, { pin: PIN, address: "fresh" }))).toBe("pin-locked-out");
    expect(code(join(store, who("Ana")))).toBe("joined");
    pass(PIN_WINDOW_MS - 1);
    expect(code(join(store, phone, { pin: PIN }))).toBe("pin-locked-out");
    pass(1);
    expect(code(join(store, phone, { pin: PIN }))).toBe("joined");
  });

  it("locks an address after twenty wrong tries across people", () => {
    const { store } = server();
    for (let p = 0; p < 5; p++) join(store, who(`P${p}`), { newPin: PIN });
    for (let i = 0; i < PIN_ATTEMPTS_PER_ADDRESS; i++) {
      expect(code(join(store, who(`P${i % 5}`, `pid-x${i}`), { pin: WRONG, address: "bad" }))).toBe("pin-wrong");
    }
    join(store, who("Fresh"), { newPin: PIN });
    expect(code(join(store, who("Fresh", "pid-y"), { pin: PIN, address: "bad" }))).toBe("pin-locked-out");
    expect(code(join(store, who("Fresh", "pid-y"), { pin: PIN, address: "good" }))).toBe("joined");
  });

  it("lets a known browser change the PIN, given the old one", () => {
    const { store } = server();
    const laptop = join(store, who("Ana"), { newPin: PIN });
    expect(store.changePin(laptop.id, WRONG, "111111", "a")).toBe("pin-wrong");
    expect(store.changePin(laptop.id, PIN, "111111", "a")).toBe("ok");
    expect(store.changePin("nobody", "111111", PIN, "a")).toBeNull();
    expect(code(join(store, who("Ana", "pid-phone"), { pin: PIN }))).toBe("pin-wrong");
    expect(code(join(store, who("Ana", "pid-phone"), { pin: "111111" }))).toBe("joined");
  });
});

describe("limits and storage", () => {
  it("keeps at most ten browsers each, dropping the longest unused", () => {
    const { store, pass } = server();
    join(store, who("Ana"), { newPin: PIN });
    for (let i = 1; i <= DEVICES_PER_PERSON; i++) {
      pass(1000);
      expect(code(join(store, who("Ana", `pid-${i}`), { pin: PIN }))).toBe("joined");
    }
    expect(store.adminPeople()).toMatchObject([{ browsers: DEVICES_PER_PERSON }]);
    expect(code(join(store, who("Ana", "pid-1", "key-pid-1")))).toBe("joined");
    expect(code(join(store, who("Ana")))).toBe("pin-required");
  });

  it("holds a limited number of people", () => {
    const store = new RoomStore(undefined, undefined, { peopleCapacity: 2 });
    join(store, who("A"), { newPin: PIN });
    join(store, who("B"), { newPin: PIN });
    expect(code(join(store, who("C"), { newPin: PIN }))).toBe("people-capacity");
    expect(code(join(store, who("A")))).toBe("joined");
  });

  it("writes no PIN, gives each hash its own salt, and reads people back after a restart", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "lanchat-pin-"));
    try {
      const { store, restart } = server(dir);
      join(store, who("Ana"), { newPin: PIN });
      join(store, who("Ben"), { newPin: PIN });
      const text = readFileSync(path.join(dir, "admin.json"), "utf8");
      expect(text).not.toContain(PIN);
      const [ana, ben] = parseAdminData(text).people!;
      expect(ana!.pin.salt).not.toBe(ben!.pin.salt);
      expect(ana!.pin.hash).not.toBe(ben!.pin.hash);
      // A known browser rejoins after the restart with no prompt; another is still asked.
      const again = restart();
      expect(code(join(again, who("Ana")))).toBe("joined");
      expect(code(join(again, who("Ana", "pid-phone")))).toBe("pin-required");
      expect(code(join(again, who("Ana", "pid-phone"), { pin: PIN }))).toBe("joined");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses a damaged list of people", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "lanchat-pin-"));
    try {
      for (const people of ["{}", '[{"name":"a"}]', '[{"name":"a","pin":{"salt":"00","hash":"00"},"devices":[]}]']) {
        writeFileSync(path.join(dir, "admin.json"), `{"version":1,"people":${people}}`);
        expect(() => AdminStore.open(dir), people).toThrow(AdminStoreError);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("forgets a name the admin resets, so the next to use it chooses a new PIN", () => {
    const { store, admin } = server();
    const laptop = join(store, who("Ana"), { newPin: PIN });
    expect(store.resetName("nobody")).toBeNull();
    expect(store.resetName("ana")).toEqual([laptop.id]);
    store.remove(laptop.id);
    expect(admin.data.people).toEqual([]);
    expect(code(join(store, who("Ana", "pid-phone")))).toBe("pin-setup");
    expect(code(join(store, who("Ana", "pid-phone"), { newPin: "222222" }))).toBe("joined");
    expect(code(join(store, who("Ana")))).toBe("pin-required");
  });
});

describe("the frames", () => {
  it("take only six digits as a PIN and short proofs", () => {
    const base = { type: "join", room: ROOM, nick: "n", pv: PROTOCOL_VERSION, pid: "p", key: "k", signature: "s" };
    expect(parseClientMessage({ ...base, pin: PIN, newPin: PIN })).toEqual({ ...base, pin: PIN, newPin: PIN });
    for (const bad of [{ pin: "12345" }, { newPin: "1234567" }, { pin: 123456 }, { key: "" }, { signature: "x".repeat(129) }]) {
      expect(parseClientMessage({ ...base, ...bad }), JSON.stringify(bad)).toBeNull();
    }
    expect(parseClientMessage({ type: "pin-change", pin: PIN, newPin: "111111" })).not.toBeNull();
    expect(parseClientMessage({ type: "pin-change", pin: PIN })).toBeNull();
  });

  it("accept only a signature over exactly what was asked", () => {
    const mine = device();
    const text = joinProofText("join", "c1", ROOM, "p");
    const signature = mine.sign(text);
    expect(verifyProof(mine.key, signature, text)).toBe(true);
    for (const other of [joinProofText("ask", "c1", ROOM, "p"), joinProofText("join", "c2", ROOM, "p"), joinProofText("join", "c1", ROOM, "q")]) {
      expect(verifyProof(mine.key, signature, other)).toBe(false);
    }
    expect(verifyProof(device().key, signature, text)).toBe(false);
    expect(verifyProof("junk", signature, text)).toBe(false);
  });

  it("accept the signature a browser makes with its WebCrypto device key", async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    const base64 = (bytes: ArrayBuffer) => Buffer.from(bytes).toString("base64");
    const text = joinProofText("join", "c1", ROOM, "p");
    const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, new TextEncoder().encode(text));
    expect(verifyProof(base64(await crypto.subtle.exportKey("raw", pair.publicKey)), base64(signature), text)).toBe(true);
  });

  it("keeps the person list unchanged by a failed try", () => {
    const people = new People();
    const person = people.create("Ana", PIN, "p", "k");
    expect(people.check([person], WRONG, "a")).toMatchObject({ ok: false, code: "pin-wrong" });
    expect(people.all()).toHaveLength(1);
    expect(person.devices).toHaveLength(1);
  });
});

describe("over a real socket", () => {
  let scratch: string;
  let running: RunningServer;
  let auth: AdminAuth;
  beforeAll(async () => {
    scratch = mkdtempSync(path.join(tmpdir(), "lanchat-pin-wire-"));
    execSync(
      `openssl req -x509 -newkey rsa:2048 -keyout ${scratch}/key.pem -out ${scratch}/cert.pem -days 1 -nodes -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost"`,
      { stdio: "ignore" },
    );
    auth = new AdminAuth(AdminStore.memory());
    running = await startServer(new RoomStore(), {
      key: readFileSync(path.join(scratch, "key.pem")),
      cert: readFileSync(path.join(scratch, "cert.pem")),
      admin: { auth, isLocal: () => true },
    });
  });
  afterAll(async () => {
    await running.stop();
    rmSync(scratch, { recursive: true, force: true });
  });

  type Frame = { type: string; code?: string; result?: string };
  async function socket() {
    const ws = new WebSocket(`wss://127.0.0.1:${running.port}`, { rejectUnauthorized: false });
    const inbox: Frame[] = [];
    let wake = () => {};
    ws.on("message", (data) => {
      inbox.push(JSON.parse(data.toString()) as Frame);
      wake();
    });
    const challenge = await challengeOf(ws);
    const next = async (...types: string[]): Promise<Frame> => {
      for (;;) {
        const at = inbox.findIndex((m) => types.includes(m.type));
        if (at >= 0) return inbox.splice(at, 1)[0]!;
        await new Promise<void>((resolve) => (wake = resolve));
      }
    };
    return { ws, challenge, next, send: (frame: unknown) => ws.send(JSON.stringify(frame)) };
  }
  const frame = (nick: string, extra: Record<string, unknown> = {}) => ({ type: "join", room: "WIRE22", nick, pid: `wire-${nick}`, pv: PROTOCOL_VERSION, ...extra });
  const attempt = async (message: unknown, browser?: Device) => {
    const peer = await socket();
    peer.send(signed(message, peer.challenge, browser));
    return { ...peer, answer: await peer.next("joined", "error") };
  };

  it("gives every connection its own challenge", async () => {
    const [a, b] = [await socket(), await socket()];
    expect(a.challenge).toBeTruthy();
    expect(a.challenge).not.toBe(b.challenge);
    a.ws.close();
    b.ws.close();
  });

  it("refuses a missing, wrong or replayed signature", async () => {
    const first = await socket();
    first.send(frame("Ana"));
    expect(await first.next("error")).toMatchObject({ code: "identity-invalid" });
    const captured = signed(frame("Ana"), first.challenge);
    first.send(captured);
    expect(await first.next("joined")).toMatchObject({ type: "joined" });
    const replay = await socket();
    replay.send(captured);
    expect(await replay.next("error")).toMatchObject({ code: "identity-invalid" });
    const moved = await socket();
    moved.send({ ...(signed(frame("Ana"), moved.challenge) as object), room: "OTHER3" });
    expect(await moved.next("error")).toMatchObject({ code: "identity-invalid" });
    first.ws.close();
    replay.ws.close();
    moved.ws.close();
  });

  it("closes the person's other session on the right PIN, and changes the PIN in the room", async () => {
    const laptop = await attempt(frame("Cat"));
    expect(laptop.answer.type).toBe("joined");
    const stranger = await attempt(frame("Cat", { pid: "wire-cat-phone", newPin: WRONG }), deviceOf("wire-cat-phone"));
    expect(stranger.answer).toMatchObject({ code: "pin-required" });
    const phone = await attempt(frame("Cat", { pid: "wire-cat-phone", pin: "135790" }));
    expect(phone.answer.type).toBe("joined");
    expect(await laptop.next("session-taken")).toBeTruthy();
    phone.send({ type: "pin-change", pin: WRONG, newPin: "222222" });
    expect(await phone.next("pin-changed")).toMatchObject({ result: "pin-wrong" });
    phone.send({ type: "pin-change", pin: "135790", newPin: "222222" });
    expect(await phone.next("pin-changed")).toMatchObject({ result: "ok" });
    for (const peer of [laptop, stranger, phone]) peer.ws.close();
  });

  it("sends a person whose name the admin reset back to choose a PIN", async () => {
    const api = async (where: string, body?: unknown, token = "") => {
      const { request } = await import("node:https");
      return new Promise<{ status: number; body: any }>((resolve, reject) => {
        const req = request(
          `https://127.0.0.1:${running.port}${where}`,
          {
            method: body === undefined ? "GET" : "POST",
            rejectUnauthorized: false,
            headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
          },
          (res) => {
            let text = "";
            res.on("data", (d) => (text += d));
            res.on("end", () => resolve({ status: res.statusCode!, body: JSON.parse(text) }));
          },
        );
        req.on("error", reject);
        req.end(body === undefined ? undefined : JSON.stringify(body));
      });
    };
    const eve = await attempt(frame("Eve"));
    expect((await api("/admin/people")).status).toBe(401);
    expect((await api("/admin/people/reset", { name: "Eve" })).status).toBe(401);
    const { token } = (await api("/admin/setup", { passcode: "246810" })).body;
    expect((await api("/admin/people", undefined, token)).body.people).toContainEqual(expect.objectContaining({ name: "Eve", browsers: 1 }));
    expect((await api("/admin/people/reset", { name: "nobody" }, token)).status).toBe(404);
    expect((await api("/admin/people/reset", { name: "eve" }, token)).status).toBe(200);
    expect(await eve.next("error")).toMatchObject({ code: "pin-reset" });
    eve.ws.close();
  });
});
