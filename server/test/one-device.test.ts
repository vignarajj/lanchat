// One device, one user: a second person joining a room from an address that is already in it is refused.
// The older rules stay: the same browser profile, or the same name, takes the seat over.

import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deviceKey, startServer } from "../src/index.ts";
import { challengeOf, signed } from "./browser.ts";
import { FATAL_JOIN_ERRORS, PROTOCOL_VERSION } from "../src/protocol.ts";
import { RoomStore } from "../src/rooms.ts";

const DEVICE = "10.0.0.5";

describe("RoomStore", () => {
  it("refuses a different name and profile from a device that is already in the room without disclosing a name", () => {
    const store = new RoomStore();
    expect(store.join("ABC123", "a", "test", "pid-1", { device: DEVICE }).ok).toBe(true);
    const second = store.join("ABC123", "b", "other", "pid-2", { device: DEVICE });
    expect(second).toMatchObject({ ok: false, code: "address-in-use" });
    if (second.ok) throw new Error("expected a refusal");
    expect(second.message).not.toContain("test");
  });

  it("is a join error the client does not retry", () => {
    expect(FATAL_JOIN_ERRORS).toContain("address-in-use");
    expect(FATAL_JOIN_ERRORS).toContain("nick-taken");
  });

  it("lets a different device in", () => {
    const store = new RoomStore();
    store.join("ABC123", "a", "test", "pid-1", { device: DEVICE });
    expect(store.join("ABC123", "b", "other", "pid-2", { device: "10.0.0.6" }).ok).toBe(true);
  });

  it("still lets the same browser profile take its seat over, even under a new name", () => {
    const store = new RoomStore();
    store.join("ABC123", "a", "test", "pid-1", { device: DEVICE });
    const again = store.join("ABC123", "b", "renamed", "pid-1", { device: DEVICE });
    expect(again).toMatchObject({ ok: true, takeover: { evictedIds: ["a"] } });
  });

  it("reports the strict IP policy first even for duplicate names", () => {
    const store = new RoomStore();
    store.join("ABC123", "a", "test", "pid-1", { device: DEVICE });
    expect(store.join("ABC123", "b", "test", "pid-2", { device: DEVICE })).toMatchObject({ ok: false, code: "address-in-use" });
  });

  it("lets the device in again once its first seat has gone", () => {
    const store = new RoomStore();
    store.join("ABC123", "a", "test", "pid-1", { device: DEVICE });
    store.join("ABC123", "keep", "someone", "pid-9", { device: "10.0.0.9" });
    store.remove("a");
    expect(store.join("ABC123", "b", "other", "pid-2", { device: DEVICE }).ok).toBe(true);
  });

  it("is the same device in another room, so only that room's seat counts", () => {
    const store = new RoomStore();
    store.join("ABC123", "a", "test", "pid-1", { device: DEVICE });
    expect(store.join("XYZ789", "b", "other", "pid-2", { device: DEVICE }).ok).toBe(true);
  });

  it("does not look at the address when none is given", () => {
    const store = new RoomStore();
    store.join("ABC123", "a", "test", "pid-1");
    expect(store.join("ABC123", "b", "other", "pid-2").ok).toBe(true);
  });
});

describe("one name, one person", () => {
  it("refuses a name that someone in the room already uses, from another browser profile", () => {
    const store = new RoomStore();
    store.join("ABC123", "a", "Ana", "pid-1");
    const second = store.join("ABC123", "b", "Ana", "pid-2");
    expect(second).toMatchObject({ ok: false, code: "nick-taken", message: "someone in that room already uses that name" });
  });

  it("does not evict a profile when a legacy client omits its id", () => {
    const store = new RoomStore();
    store.join("ABC123", "a", "Ana", "pid-1");
    expect(store.join("ABC123", "b", "Ana")).toMatchObject({ ok: false, code: "nick-taken" });
  });

  it("counts a name the same in any case", () => {
    const store = new RoomStore();
    store.join("ABC123", "a", "Ana", "pid-1");
    expect(store.join("ABC123", "b", "ANA", "pid-2")).toMatchObject({ ok: false, code: "nick-taken" });
  });

  it("lets the same browser profile come back under its own name, taking its seat over", () => {
    const store = new RoomStore();
    store.join("ABC123", "a", "Ana", "pid-1");
    expect(store.join("ABC123", "b", "Ana", "pid-1")).toMatchObject({ ok: true, takeover: { evictedIds: ["a"] } });
  });

  it("gives the name back when the first person has left", () => {
    const store = new RoomStore();
    store.join("ABC123", "a", "Ana", "pid-1");
    store.join("ABC123", "keep", "Ben", "pid-9");
    store.remove("a");
    expect(store.join("ABC123", "b", "Ana", "pid-2").ok).toBe(true);
  });

  it("keeps the older rule for clients that send no profile id: the same name takes the seat over", () => {
    const store = new RoomStore();
    store.join("ABC123", "a", "Ana");
    expect(store.join("ABC123", "b", "Ana")).toMatchObject({ ok: true, takeover: { evictedIds: ["a"] } });
  });

  it("is the same name in another room, so only that room counts", () => {
    const store = new RoomStore();
    store.join("ABC123", "a", "Ana", "pid-1");
    expect(store.join("XYZ789", "b", "Ana", "pid-2").ok).toBe(true);
  });
});

describe("deviceKey", () => {
  const own = ["192.168.1.20"];
  it("sees an IPv4 address inside an IPv6 one as the IPv4 address", () => {
    expect(deviceKey("::ffff:192.168.1.77", own)).toBe("192.168.1.77");
  });
  it("sees this computer's loopback and LAN addresses as one device", () => {
    expect(deviceKey("127.0.0.1", own)).toBe("this-computer");
    expect(deviceKey("::1", own)).toBe("this-computer");
    expect(deviceKey("::ffff:127.0.0.1", own)).toBe("this-computer");
    expect(deviceKey("192.168.1.20", own)).toBe("this-computer");
  });
  it("has no device when there is no address", () => {
    expect(deviceKey(undefined, own)).toBeUndefined();
    expect(deviceKey("", own)).toBeUndefined();
  });
});

describe("the server", () => {
  let scratch: string;
  beforeAll(() => {
    scratch = mkdtempSync(path.join(tmpdir(), "lanchat-device-"));
    execSync(
      `openssl req -x509 -newkey rsa:2048 -keyout ${scratch}/key.pem -out ${scratch}/cert.pem -days 1 -nodes -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1"`,
      { stdio: "ignore" },
    );
  });
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  /** Joins as someone and says what came back first: "joined", or the error code. */
  async function tryJoin(port: number, nick: string, pid: string): Promise<{ type: string; code?: string; message?: string }> {
    const ws = new WebSocket(`wss://127.0.0.1:${port}`, { rejectUnauthorized: false });
    const first = new Promise<{ type: string; code?: string; message?: string }>((resolve, reject) => {
      ws.on("message", (data) => {
        const msg = JSON.parse(data.toString());
        if (msg.type === "joined" || msg.type === "error") resolve(msg);
      });
      ws.on("error", reject);
      setTimeout(() => reject(new Error("no answer")), 3000);
    });
    const challenged = challengeOf(ws);
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));
    ws.send(JSON.stringify(signed({ type: "join", room: "DEV123", nick, pid, pv: PROTOCOL_VERSION }, await challenged)));
    const answer = await first;
    opened.push(ws);
    return answer;
  }
  const opened: WebSocket[] = [];
  afterAll(() => opened.forEach((ws) => ws.close()));

  const boot = (onePerDevice: boolean) =>
    startServer(new RoomStore(), {
      key: readFileSync(path.join(scratch, "key.pem")),
      cert: readFileSync(path.join(scratch, "cert.pem")),
      onePerDevice,
      lanAddresses: () => [],
    });

  it("refuses the second person from one address when the rule is on", async () => {
    const server = await boot(true);
    try {
      expect(await tryJoin(server.port, "test", "pid-1")).toMatchObject({ type: "joined" });
      expect(await tryJoin(server.port, "other", "pid-2")).toMatchObject({ type: "error", code: "address-in-use" });
    } finally {
      await server.stop();
    }
  });

  it("lets both in when the rule is off, which is how the server starts in tests", async () => {
    const server = await boot(false);
    try {
      expect(await tryJoin(server.port, "test", "pid-1")).toMatchObject({ type: "joined" });
      expect(await tryJoin(server.port, "other", "pid-2")).toMatchObject({ type: "joined" });
    } finally {
      await server.stop();
    }
  });
});
