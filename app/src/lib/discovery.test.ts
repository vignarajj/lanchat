// The nearby-rooms client: a separate socket that lists rooms and asks to join
// one. Headless, with a fake socket, like the signaling client tests.

import { describe, expect, it } from "vitest";
import { joinProofText } from "@protocol";
import { DiscoveryClient, type DiscoveryState } from "./discovery.ts";

class FakeSocket {
  sent: unknown[] = [];
  closed = false;
  private handlers = new Map<string, (ev: unknown) => void>();
  addEventListener(name: string, fn: (ev: never) => void): void {
    this.handlers.set(name, fn as (ev: unknown) => void);
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  close(): void {
    this.closed = true;
    this.handlers.get("close")?.({ code: 1000 });
  }
  open(): void {
    this.handlers.get("open")?.({});
  }
  push(frame: unknown): void {
    this.handlers.get("message")?.({ data: typeof frame === "string" ? frame : JSON.stringify(frame) });
  }
  drop(): void {
    this.handlers.get("close")?.({ code: 1006 });
  }
}

function make() {
  const sockets: FakeSocket[] = [];
  const log = {
    states: [] as DiscoveryState[],
    rooms: [] as unknown[],
    sent: [] as unknown[],
    approved: [] as unknown[],
    denied: [] as unknown[],
    errors: [] as string[],
  };
  const client = new DiscoveryClient(
    {
      onState: (s) => log.states.push(s),
      onRooms: (r) => log.rooms.push(r),
      onSent: (i) => log.sent.push(i),
      onApproved: (i) => log.approved.push(i),
      onDenied: (i) => log.denied.push(i),
      onError: (c) => log.errors.push(c),
    },
    () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
  );
  return { client, sockets, log };
}

const listing = { id: "L1", name: "Lounge", count: 2, capacity: 5, state: "open" };

describe("DiscoveryClient", () => {
  it("asks for the list when the socket opens and passes the lists it gets on", () => {
    const { client, sockets, log } = make();
    client.open("wss://x");
    expect(client.state).toBe("connecting");
    sockets[0]!.open();
    expect(client.state).toBe("open");
    expect(sockets[0]!.sent).toEqual([{ type: "discover" }]);
    sockets[0]!.push({ type: "rooms", rooms: [listing] });
    sockets[0]!.push({ type: "rooms", rooms: [] });
    expect(log.rooms).toEqual([[listing], []]);
  });

  it("ignores malformed and unknown frames", () => {
    const { client, sockets, log } = make();
    client.open("wss://x");
    sockets[0]!.open();
    sockets[0]!.push("not json");
    sockets[0]!.push("null");
    sockets[0]!.push({ type: "rooms" });
    sockets[0]!.push({ type: "request-sent", id: "r1" });
    sockets[0]!.push({ type: "request-approved", id: "r1", room: "bad", token: "t" });
    sockets[0]!.push({ type: "something-new", x: 1 });
    expect(log).toMatchObject({ rooms: [], sent: [], approved: [], denied: [], errors: [] });
  });

  it("sends a request and reports sent, approved and denied", () => {
    const { client, sockets, log } = make();
    client.open("wss://x");
    sockets[0]!.open();
    client.requestJoin("L1", "zed", "pid-z");
    client.requestJoin("L1", "zed");
    client.cancel();
    expect(sockets[0]!.sent.slice(1)).toEqual([
      { type: "request-join", listing: "L1", nick: "zed", pid: "pid-z" },
      { type: "request-join", listing: "L1", nick: "zed" },
      { type: "request-cancel" },
    ]);
    sockets[0]!.push({ type: "request-sent", id: "r1", ttlMs: 120000 });
    sockets[0]!.push({ type: "request-approved", id: "r1", room: "ABC234", token: "tok" });
    sockets[0]!.push({ type: "request-denied", id: "r2", reason: "denied" });
    expect(log.sent).toEqual([{ id: "r1", ttlMs: 120000 }]);
    expect(log.approved).toEqual([{ id: "r1", room: "ABC234", token: "tok" }]);
    expect(log.denied).toEqual([{ id: "r2", reason: "denied" }]);
  });

  it("signs a request with this connection's challenge and sends the PIN with it", async () => {
    const sockets: FakeSocket[] = [];
    const signed: string[] = [];
    const client = new DiscoveryClient(
      {},
      () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      async (text) => {
        signed.push(text);
        return { key: "KEY", signature: "SIG" };
      },
    );
    client.open("wss://x");
    sockets[0]!.open();
    sockets[0]!.push({ type: "challenge", challenge: "c1" });
    await client.requestJoin("L1", "zed", "pid-z", "123456");
    expect(signed).toEqual([joinProofText("ask", "c1", "L1", "pid-z")]);
    expect(sockets[0]!.sent.at(-1)).toEqual({
      type: "request-join", listing: "L1", nick: "zed", pid: "pid-z", key: "KEY", signature: "SIG", pin: "123456",
    });
    // Cancelled while it was being signed: nothing is asked.
    const asking = client.requestJoin("L1", "zed", "pid-z");
    client.cancel();
    await asking;
    expect(sockets[0]!.sent.at(-1)).toEqual({ type: "request-cancel" });
  });

  it("surfaces a refused ask by its code", () => {
    const { client, sockets, log } = make();
    client.open("wss://x");
    sockets[0]!.open();
    sockets[0]!.push({ type: "rooms", rooms: [listing] });
    sockets[0]!.push({ type: "error", code: "request-cooldown", message: "the room said no" });
    expect(log.errors).toEqual(["request-cooldown"]);
    expect(client.state).toBe("open");
  });

  it("does not send before the socket is open", () => {
    const { client, sockets } = make();
    client.open("wss://x");
    client.requestJoin("L1", "zed");
    expect(sockets[0]!.sent).toEqual([]);
  });

  it("treats an older server and the operator switch as unavailable, not as an error", () => {
    const old = make();
    old.client.open("wss://x");
    old.sockets[0]!.open();
    old.sockets[0]!.push({ type: "error", code: "bad-frame", message: "unrecognized message" });
    expect(old.client.state).toBe("unavailable");
    expect(old.log.errors).toEqual([]);
    old.sockets[0]!.drop();
    expect(old.client.state).toBe("unavailable"); // stays hidden, not "closed"

    const off = make();
    off.client.open("wss://x");
    off.sockets[0]!.open();
    off.sockets[0]!.push({ type: "error", code: "discovery-off", message: "off" });
    expect(off.client.state).toBe("unavailable");
  });

  it("reports bad-frame as an ordinary error once a list has arrived", () => {
    const { client, sockets, log } = make();
    client.open("wss://x");
    sockets[0]!.open();
    sockets[0]!.push({ type: "rooms", rooms: [] });
    sockets[0]!.push({ type: "error", code: "bad-frame", message: "x" });
    expect(client.state).toBe("open");
    expect(log.errors).toEqual(["bad-frame"]);
  });

  it("reports a dropped connection as closed and can be reopened", () => {
    const { client, sockets, log } = make();
    client.open("wss://x");
    sockets[0]!.open();
    sockets[0]!.drop();
    expect(client.state).toBe("closed");
    client.open("wss://x");
    expect(sockets).toHaveLength(2);
    sockets[1]!.open();
    expect(client.state).toBe("open");
    expect(log.states).toEqual(["connecting", "open", "closed", "connecting", "open"]);
  });

  it("reports a malformed address as closed instead of throwing", () => {
    const states: string[] = [];
    const client = new DiscoveryClient({ onState: (s) => states.push(s) }, () => {
      throw new SyntaxError("bad url");
    });
    expect(() => client.open("not a url")).not.toThrow();
    expect(client.state).toBe("closed");
    expect(states).toEqual(["connecting", "closed"]);
  });

  it("closes cleanly and ignores a stale socket after reopening", () => {
    const { client, sockets, log } = make();
    client.open("wss://x");
    sockets[0]!.open();
    client.open("wss://x"); // reopen: the first socket is closed
    expect(sockets[0]!.closed).toBe(true);
    sockets[0]!.push({ type: "rooms", rooms: [listing] }); // late frame from the old socket
    expect(log.rooms).toEqual([]);
    sockets[1]!.open();
    client.close();
    expect(sockets[1]!.closed).toBe(true);
    expect(client.state).toBe("closed");
  });
});
