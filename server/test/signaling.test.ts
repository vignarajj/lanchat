// End-to-end signaling tests: real wss clients against a throwaway
// self-signed server. Pins the plan's contract — roster + setup relay only,
// strict frame validation, heartbeat eviction, five-peer ceiling.

import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IncomingMessage, ServerResponse } from "node:http";
import { RoomStore } from "../src/rooms.ts";
import { serveStatic, startServer, type RunningServer } from "../src/index.ts";

let server: RunningServer;
let store: RoomStore;
let scratch: string;

interface Client {
  ws: WebSocket;
  id: () => string;
  next: <T = Record<string, unknown>>(type: string) => Promise<T>;
  send: (msg: unknown) => void;
  close: () => Promise<void>;
}

function connect(): Promise<Client> {
  const socket = new WebSocket(`wss://${SIGNAL_WS_HOST}:${server.port}`, { rejectUnauthorized: false });
  const inbox: Record<string, unknown>[] = [];
  const waiters: { type: string | null; resolve: (msg: Record<string, unknown>) => void }[] = [];
  let selfId = "";
  socket.on("message", (data) => {
    const msg = JSON.parse(data.toString()) as Record<string, unknown>;
    const idx = inbox.length === 0 ? waiters.findIndex((w) => !w.type || w.type === msg["type"]) : -1;
    if (msg["type"] === "joined") selfId = msg["id"] as string;
    if (idx >= 0) waiters.splice(idx, 1)[0]!.resolve(msg);
    else inbox.push(msg);
  });
  const next = async <T = Record<string, unknown>>(type: string): Promise<T> => {
    const idx = inbox.findIndex((m) => m["type"] === type);
    if (idx >= 0) return inbox.splice(idx, 1)[0] as T;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), 2000);
      waiters.push({ type, resolve: (msg) => { clearTimeout(timer); resolve(msg as T); } });
    });
  };
  return new Promise((resolve, reject) => {
    socket.once("open", () =>
      resolve({
        ws: socket,
        id: () => selfId,
        next,
        send: (msg: unknown) => socket.send(JSON.stringify(msg)),
        close: async () => {
          socket.close();
          await new Promise<void>((res) => socket.on("close", () => res()));
        },
      }),
    );
    socket.once("error", reject);
  });
}

const SIGNAL_WS_HOST = "127.0.0.1"; // server binds IPv4; avoid ::1 refusals

async function joinRoom(client: Client, code: string, nick: string): Promise<void> {
  client.send({ type: "join", room: code, nick });
  await client.next("joined");
}

interface JoinedMsg {
  type: "joined";
  id: string;
  nick: string;
  peers: { id: string; nick: string }[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  scratch = mkdtempSync(path.join(tmpdir(), "lanchat-test-"));
  execSync(
    `openssl req -x509 -newkey rsa:2048 -keyout ${scratch}/key.pem -out ${scratch}/cert.pem -days 1 -nodes -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost"`,
  );
  store = new RoomStore();
  server = await startServer(store, {
    key: readFileSync(path.join(scratch, "key.pem")),
    cert: readFileSync(path.join(scratch, "cert.pem")),
    heartbeatMs: 60,
    sweepMs: 60,
  });
}, 15_000);

afterAll(async () => {
  await server.stop();
});

describe("signaling", () => {
  it("echoes a joined self and roster, then updates everyone on the next join", async () => {
    const alpha = await connect();
    alpha.send({ type: "join", room: "AAA222", nick: "alpha" });
    const alphaSelf = await alpha.next<JoinedMsg>("joined");
    expect(alphaSelf.peers).toEqual([{ id: expect.any(String), nick: "alpha" }]);

    const beta = await connect();
    beta.send({ type: "join", room: "AAA222", nick: "beta" });
    const betaSelf = await beta.next<JoinedMsg>("joined");
    expect(betaSelf.peers).toHaveLength(2);
    const alphaRoster = await alpha.next<{ peers: unknown[] }>("peers");
    expect(alphaRoster.peers).toHaveLength(2);

    await Promise.all([alpha.close(), beta.close()]);
  });

  it("rejects malformed join frames with errors, not crashes", async () => {
    const bad = await connect();
    bad.send({ type: "join", room: "NOPE", nick: "x" });
    await expect(bad.next("error")).resolves.toMatchObject({ code: "bad-frame" });
    bad.send({ type: "join", room: "AAA333", nick: "" });
    await expect(bad.next("error")).resolves.toMatchObject({ code: "bad-frame" });
    bad.send("nonsense");
    await expect(bad.next("error")).resolves.toMatchObject({ code: "bad-frame" });
    await bad.close();
  });

  it("routes sdp and ice frames to the named peer with origin attached", async () => {
    const alpha = await connect();
    const beta = await connect();
    await joinRoom(alpha, "BBB333", "alpha");
    const betaSelf = await (async () => {
      beta.send({ type: "join", room: "BBB333", nick: "beta" });
      return beta.next<JoinedMsg>("joined");
    })();
    await alpha.next("peers");

    alpha.send({ type: "relay", to: betaSelf.id, kind: "sdp", payload: { sdp: "offer-body" } });
    const got = await beta.next<{ from: { nick: string }; kind: string; payload: unknown }>("relay");
    expect(got.from.nick).toBe("alpha");
    expect(got.kind).toBe("sdp");
    expect(got.payload).toEqual({ sdp: "offer-body" });

    beta.send({ type: "relay", to: alpha.id(), kind: "ice", payload: { candidate: "c0" } });
    const ice = await alpha.next<{ kind: string; payload: unknown }>("relay");
    expect(ice.kind).toBe("ice");
    expect(ice.payload).toEqual({ candidate: "c0" });

    await Promise.all([alpha.close(), beta.close()]);
  });

  it("rejects relay kinds that are not connection setup", async () => {
    const solo = await connect();
    await joinRoom(solo, "CCC444", "solo");
    solo.send({ type: "relay", to: "p0", kind: "text", payload: "hi" });
    await expect(solo.next("error")).resolves.toMatchObject({ code: "bad-frame" });
    await solo.close();
  });

  it("answers relays to absent peers with unknown-peer", async () => {
    const solo = await connect();
    await joinRoom(solo, "DDD555", "solo");
    solo.send({ type: "relay", to: "p999", kind: "sdp", payload: {} });
    await expect(solo.next("error")).resolves.toMatchObject({ code: "unknown-peer" });
    await solo.close();
  });

  it("caps rooms at five peers (group = 5 including host)", async () => {
    const code = "FFF777";
    const clients: Client[] = [];
    for (let i = 0; i < 5; i++) {
      const c = await connect();
      clients.push(c);
      c.send({ type: "join", room: code, nick: `n${i}` });
      await c.next("joined");
    }
    const sixth = await connect();
    sixth.send({ type: "join", room: code, nick: "sixth" });
    await expect(sixth.next("error")).resolves.toMatchObject({ code: "room-full" });
    await Promise.all([...clients.map((c) => c.close()), sixth.close()]);
  });

  it("evicts silent clients via heartbeat and sweeps empty rooms", async () => {
    const alpha = await connect();
    await joinRoom(alpha, "EEE666", "alpha");
    alpha.ws.terminate();
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && store.roomOf("EEE666") !== undefined) {
      await sleep(50);
    }
    expect(store.roomOf("EEE666")).toBeUndefined();
  });

  it("removes leaving peers from every other roster", async () => {
    const alpha = await connect();
    const beta = await connect();
    await joinRoom(alpha, "GGG888", "alpha");
    await joinRoom(beta, "GGG888", "beta");
    await alpha.next("peers");
    await beta.close();
    const after = await alpha.next<{ peers: { id: string; nick: string }[] }>("peers");
    expect(after.peers).toHaveLength(1);
    await alpha.close();
  });
});

describe("static serving", () => {
  it("serves index.html with html content type and blocks traversal", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "lanchat-static-"));
    writeFileSync(path.join(root, "index.html"), "<html>ok</html>");
    const res = captureResponse();
    serveStatic(root)({ url: "/" } as unknown as IncomingMessage, res as unknown as ServerResponse);
    await waitFor(() => res.status !== 0);
    expect(res.status).toBe(200);
    expect(res.headers?.["content-type"]).toContain("text/html");
    expect(String(res.body)).toContain("ok");

    const blocked = captureResponse();
    serveStatic(root)({ url: "/../etc/passwd" } as unknown as IncomingMessage, blocked as unknown as ServerResponse);
    expect(blocked.status).toBe(400);
  });
});

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!predicate() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
}

interface CapturedResponse {
  status: number;
  headers?: Record<string, string>;
  body?: string;
}

function captureResponse(): CapturedResponse {
  const status: { current: number } = { current: 0 };
  const headers: { current: Record<string, string> | undefined } = { current: undefined };
  const body: { current: string } = { current: "" };
  const recorder = {
    writeHead(code: number, h?: Record<string, string>) {
      status.current = code;
      headers.current = h ?? {};
      return recorder;
    },
    end(b?: string) {
      body.current = b ?? "";
      return recorder;
    },
  };
  return new Proxy(recorder, {
    get(target, prop) {
      if (prop === "status") return status.current;
      if (prop === "headers") return headers.current;
      if (prop === "body") return body.current;
      return (target as never as Record<string, never>)[prop as string];
    },
  }) as unknown as CapturedResponse;
}
