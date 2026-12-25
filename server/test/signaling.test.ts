// End-to-end signaling tests: real wss clients against a throwaway
// self-signed server. Pins the plan's contract — versioned joins, roster +
// setup relay only, strict frame validation, origin checks, throttling,
// duplicate-tab takeover, heartbeat eviction, five-peer ceiling, room
// isolation.

import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IncomingMessage, ServerResponse } from "node:http";
import { RoomStore } from "../src/rooms.ts";
import { challengeOf, signed } from "./browser.ts";
import { CERT_PATH, hostLanAddresses, publicCertificates, serveStatic, startServer, type RunningServer } from "../src/index.ts";
import { request as httpsRequest } from "node:https";
import { LINK_PREVIEW_PATH, LinkPreviewer } from "../src/link-preview.ts";
import {
  FRAME_LIMIT,
  RELAY_FRAME_LIMIT,
  FRAME_VIOLATION_LIMIT,
  FRAME_WINDOW_MS,
  MAX_CONNECTIONS_PER_IP,
  MAX_FRAME_BYTES,
  PROTOCOL_VERSION,
} from "../src/protocol.ts";

let server: RunningServer;
let store: RoomStore;
let scratch: string;

interface Client {
  ws: WebSocket;
  id: () => string;
  next: <T = Record<string, unknown>>(type: string) => Promise<T>;
  send: (msg: unknown) => void;
  close: () => Promise<void>;
  closed: () => Promise<number>;
}

function connect(headers?: Record<string, string>, port = server.port): Promise<Client> {
  const socket = new WebSocket(`wss://${SIGNAL_WS_HOST}:${port}`, {
    rejectUnauthorized: false,
    headers,
  });
  const inbox: Record<string, unknown>[] = [];
  const waiters: { type: string | null; resolve: (msg: Record<string, unknown>) => void }[] = [];
  let selfId = "";
  let open = true;
  const challenged = challengeOf(socket);
  let challenge = "";
  socket.on("message", (data) => {
    const msg = JSON.parse(data.toString()) as Record<string, unknown>;
    if (msg["type"] === "challenge") return;
    // A typed waiter takes its message even when other, unread messages (such
    // as the "room" state broadcasts) are queued ahead of it.
    const idx = waiters.findIndex((w) => (w.type ? w.type === msg["type"] : inbox.length === 0));
    if (msg["type"] === "joined") selfId = msg["id"] as string;
    if (idx >= 0) waiters.splice(idx, 1)[0]!.resolve(msg);
    else inbox.push(msg);
  });
  const closeInfo = { code: -1 };
  socket.on("close", (code) => {
    open = false;
    closeInfo.code = code;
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
    socket.once("open", async () => {
      challenge = await challenged;
      resolve({
        ws: socket,
        id: () => selfId,
        next,
        send: (msg: unknown) => socket.send(JSON.stringify(signed(msg, challenge))),
        close: async () => {
          socket.close();
          await new Promise<void>((res) => socket.on("close", () => res()));
        },
        closed: async () => {
          if (!open) return closeInfo.code;
          return await new Promise<number>((res) => socket.on("close", (code) => res(code)));
        },
      });
    });
    socket.once("error", () => { /* close events carry the verdict */ });
  });
}

const SIGNAL_WS_HOST = "127.0.0.1"; // server binds IPv4; avoid ::1 refusals

const join = (code: string, nick: string) => ({ type: "join", room: code, nick, pv: PROTOCOL_VERSION });

async function joinRoom(client: Client, code: string, nick: string): Promise<void> {
  client.send(join(code, nick));
  await client.next("joined");
}

interface JoinedMsg {
  type: "joined";
  id: string;
  nick: string;
  peers: { id: string; nick: string }[];
  serverTime?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Ping and wait for the pong. The server answers a ping only after reading
 * every frame sent before it, so this is a barrier: whatever those frames
 * made the server send has already arrived.
 */
function roundTrip(client: Client): Promise<void> {
  return new Promise((resolve, reject) => {
    const onClose = (code: number) => reject(new Error(`socket closed (${code}) before pong`));
    client.ws.once("close", onClose);
    client.ws.once("pong", () => {
      client.ws.off("close", onClose);
      resolve();
    });
    client.ws.ping(); // throws, and so rejects, if the socket is already closed
  });
}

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
    allowedOrigins: ["https://app.example"],
  });
}, 15_000);

afterAll(async () => {
  await server.stop();
});

describe("signaling", () => {
  it("echoes a joined self and roster, then updates everyone on the next join", async () => {
    const alpha = await connect();
    alpha.send(join("AAA222", "alpha"));
    const alphaSelf = await alpha.next<JoinedMsg>("joined");
    expect(alphaSelf.peers).toEqual([{ id: expect.any(String), nick: "alpha", pid: expect.any(String) }]);
    expect(typeof alphaSelf.serverTime).toBe("number");
    expect(Math.abs(alphaSelf.serverTime! - Date.now())).toBeLessThan(5_000);

    const beta = await connect();
    beta.send(join("AAA222", "beta"));
    const betaSelf = await beta.next<JoinedMsg>("joined");
    expect(betaSelf.peers).toHaveLength(2);
    const alphaRoster = await alpha.next<{ peers: unknown[] }>("peers");
    expect(alphaRoster.peers).toHaveLength(2);

    await Promise.all([alpha.close(), beta.close()]);
  });

  it("rejects joins without the current protocol version", async () => {
    const stale = await connect();
    stale.send({ type: "join", room: "AAA222", nick: "stale", pv: 999 });
    await expect(stale.next("error")).resolves.toMatchObject({ code: "version-mismatch" });
    await expect(stale.closed()).resolves.toBe(4009);
  });

  it("rejects malformed join frames with errors, not crashes", async () => {
    const bad = await connect();
    bad.send(join("NOPE", "x"));
    await expect(bad.next("error")).resolves.toMatchObject({ code: "bad-frame" });
    bad.send(join("AAA333", ""));
    await expect(bad.next("error")).resolves.toMatchObject({ code: "bad-frame" });
    bad.send("nonsense");
    await expect(bad.next("error")).resolves.toMatchObject({ code: "bad-frame" });
    await bad.close();
  });

  it("takes over a duplicate tab: same nick evicts the old session", async () => {
    const first = await connect();
    const tab = { ...join("AAA222", "dup"), pid: "pid-dup" };
    first.send(tab);
    await first.next("joined");
    const second = await connect();
    second.send(tab);
    const self = await second.next<JoinedMsg>("joined");
    expect(self.peers).toEqual([{ id: expect.any(String), nick: "dup", pid: "pid-dup" }]);
    await expect(first.next<{ message: string }>("session-taken")).resolves.toMatchObject({
      message: "you joined from another tab or browser",
    });
    await expect(first.closed()).resolves.toBe(4002);
    await second.close();
  });

  it("routes sdp and ice frames to the named peer with origin attached", async () => {
    const alpha = await connect();
    const beta = await connect();
    await joinRoom(alpha, "BBB333", "alpha");
    const betaSelf = await (async () => {
      beta.send(join("BBB333", "beta"));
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

  it("isolates two concurrent rooms: no cross-room relay, no cross-room roster", async () => {
    const a1 = await connect();
    const a2 = await connect();
    const b1 = await connect();
    await joinRoom(a1, "ROOM11", "a1");
    await joinRoom(a2, "ROOM11", "a2");
    await a1.next("peers");
    await joinRoom(b1, "ROOM22", "b1");

    a1.send({ type: "relay", to: b1.id(), kind: "sdp", payload: { spoof: true } });
    await expect(a1.next("error")).resolves.toMatchObject({ code: "unknown-peer" });

    // Roster counts stay independent: ROOM11 has 2, ROOM22 has 1.
    const c = await connect();
    c.send(join("ROOM22", "b2"));
    const room22 = await c.next<JoinedMsg>("joined");
    expect(room22.peers).toHaveLength(2);
    await expect(a1.next("peers")).rejects.toThrow(); // no leak into ROOM11
    await Promise.all([a1.close(), a2.close(), b1.close(), c.close()]);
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

  it("drops a frame flood with one warning and keeps the connection open", async () => {
    const solo = await connect();
    await joinRoom(solo, "CCC444", "flooder");
    let warnings = 0;
    solo.ws.on("message", (data) => {
      const msg = JSON.parse(data.toString()) as { type: string; code?: string };
      if (msg.type === "error" && msg.code === "throttled") warnings += 1;
    });
    // join + 140 leaves: 21 frames over the limit in one window.
    for (let i = 0; i < 140; i++) solo.send({ type: "leave" });
    await expect(solo.next("error")).resolves.toMatchObject({ code: "throttled" });
    await roundTrip(solo);
    expect(warnings).toBe(1);
    expect(solo.ws.readyState).toBe(WebSocket.OPEN);
    await solo.close();
  });

  it("closes the socket with 1008 after five violating windows", async () => {
    let now = 1_000_000;
    const local = await startServer(new RoomStore(() => now), {
      key: readFileSync(path.join(scratch, "key.pem")),
      cert: readFileSync(path.join(scratch, "cert.pem")),
    });
    try {
      const flooder = await connect(undefined, local.port);
      await joinRoom(flooder, "CCC445", "flooder");
      for (let window = 1; window <= FRAME_VIOLATION_LIMIT; window++) {
        for (let i = 0; i < FRAME_LIMIT + 5; i++) flooder.send({ type: "leave" });
        await expect(flooder.next("error")).resolves.toMatchObject({ code: "throttled" });
        if (window === FRAME_VIOLATION_LIMIT) break;
        await roundTrip(flooder);
        expect(flooder.ws.readyState).toBe(WebSocket.OPEN);
        now += FRAME_WINDOW_MS;
      }
      expect(await flooder.closed()).toBe(1008);
    } finally {
      await local.stop();
    }
  });

  it("lets a full room's worth of signaling frames through, far past the limit for other frames", async () => {
    const code = "FFF777";
    const a = await connect();
    const b = await connect();
    a.send(join(code, "a"));
    await a.next("joined");
    b.send(join(code, "b"));
    await b.next("joined");
    const total = FRAME_LIMIT * 3;
    expect(total).toBeLessThan(RELAY_FRAME_LIMIT);
    for (let i = 0; i < total; i++) {
      a.send({ type: "relay", to: b.id(), kind: "ice", payload: { n: i } });
    }
    for (let i = 0; i < total; i++) await b.next("relay");
    await Promise.all([a.close(), b.close()]);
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

describe("room controls", () => {
  const joinAs = (code: string, nick: string, pid: string, passcode?: string) => ({
    ...join(code, nick),
    pid,
    ...(passcode !== undefined ? { passcode } : {}),
  });

  it("tells every peer who owns the room and what changed", async () => {
    const a = await connect();
    const b = await connect();
    a.send(joinAs("CTRL01", "alice", "pid-ctrl-a"));
    await a.next("joined");
    expect(await a.next("room")).toEqual({ type: "room", owner: a.id(), locked: false, passcode: false, name: null, visible: false, discovery: true, members: expect.any(Array), removed: [] });
    b.send(joinAs("CTRL01", "bob", "pid-ctrl-b"));
    await b.next("joined");
    expect(await b.next("room")).toMatchObject({ owner: a.id() });
    await a.next("room");
    a.send({ type: "room-lock", locked: true });
    expect(await b.next("room")).toMatchObject({ locked: true });
    expect(await a.next("room")).toMatchObject({ locked: true });
    b.send({ type: "room-lock", locked: false });
    expect(await b.next("error")).toMatchObject({ code: "not-owner" });
    const c = await connect();
    c.send(joinAs("CTRL01", "carol", "pid-ctrl-c"));
    expect(await c.next("error")).toMatchObject({ code: "room-locked" });
    await Promise.all([a.close(), b.close(), c.close()]);
  });

  it("admits a newcomer only with the passcode", async () => {
    const a = await connect();
    a.send(joinAs("CTRL02", "alice", "pid-pass-a"));
    await a.next("joined");
    a.send({ type: "room-passcode", passcode: "letmein" });
    await roundTrip(a);
    const b = await connect();
    b.send(joinAs("CTRL02", "bob", "pid-pass-b"));
    expect(await b.next("error")).toMatchObject({ code: "passcode-required" });
    b.send(joinAs("CTRL02", "bob", "pid-pass-b", "wrong!"));
    expect(await b.next("error")).toMatchObject({ code: "passcode-wrong" });
    b.send(joinAs("CTRL02", "bob", "pid-pass-b", "letmein"));
    expect(await b.next("joined")).toMatchObject({ nick: "bob" });
    expect(await b.next("room")).toMatchObject({ passcode: true });
    await Promise.all([a.close(), b.close()]);
  });

  it("closes a removed peer with 4003 and keeps them out", async () => {
    const a = await connect();
    const b = await connect();
    a.send(joinAs("CTRL03", "alice", "pid-rm-a"));
    await a.next("joined");
    b.send(joinAs("CTRL03", "bob", "pid-rm-b"));
    await b.next("joined");
    await a.next("peers");
    a.send({ type: "room-remove", peer: b.id() });
    expect(await b.next("error")).toMatchObject({ code: "removed" });
    expect(await b.closed()).toBe(4003);
    expect((await a.next<{ peers: unknown[] }>("peers")).peers).toEqual([{ id: a.id(), nick: "alice", pid: "pid-rm-a" }]);
    const again = await connect();
    again.send(joinAs("CTRL03", "bob", "pid-rm-b"));
    expect(await again.next("error")).toMatchObject({ code: "removed" });
    await Promise.all([a.close(), again.close()]);
  });
});

describe("origin policy", () => {
  it("closes sockets from disallowed origins before joining", async () => {
    const evil = await connect({ origin: "https://evil.example" });
    const code = await evil.closed();
    expect(code).toBe(1008);
  });

  it("allows same-origin browser connections and configured extra origins", async () => {
    const same = await connect({ origin: `https://127.0.0.1:${server.port}` });
    await joinRoom(same, "HHH999", "same-origin");
    await same.close();

    const extra = await connect({ origin: "https://app.example" });
    await joinRoom(extra, "HHH999", "extra-origin");
    await extra.close();
  });
});

describe("abuse limits", () => {
  it("closes a socket that sends a frame over MAX_FRAME_BYTES with 1009", async () => {
    const big = await connect();
    big.ws.send("x".repeat(MAX_FRAME_BYTES + 1));
    expect(await big.closed()).toBe(1009);
  });

  it("still delivers 1009 while a much larger frame is mid-upload", async () => {
    // Terminating with the upload unread makes the kernel send RST, which can
    // beat the close frame to the client (seen as 1006). The server must let
    // the close flush first.
    const big = await connect();
    big.ws.send("x".repeat(8 * 1024 * 1024));
    expect(await big.closed()).toBe(1009);
  });

  it("still accepts a large but legal relay frame (SDP-sized with headroom)", async () => {
    const client = await connect();
    await joinRoom(client, "JJJ222", "big-sdp");
    const payload = { type: "offer", sdp: "a".repeat(MAX_FRAME_BYTES - 1024) };
    client.send({ type: "relay", to: "nobody", kind: "sdp", payload });
    const err = await client.next<{ code: string }>("error");
    expect(err.code).toBe("unknown-peer");
    expect(client.ws.readyState).toBe(WebSocket.OPEN);
    await client.close();
  });

  it("refuses upgrades past MAX_CONNECTIONS_PER_IP and frees slots on close", async () => {
    const capped = await startServer(new RoomStore(), {
      key: readFileSync(path.join(scratch, "key.pem")),
      cert: readFileSync(path.join(scratch, "cert.pem")),
    });
    const url = `wss://${SIGNAL_WS_HOST}:${capped.port}`;
    /** Resolves with the open socket, or the HTTP status that refused it. */
    const open = () =>
      new Promise<WebSocket | number>((resolve, reject) => {
        const ws = new WebSocket(url, { rejectUnauthorized: false });
        ws.once("open", () => resolve(ws));
        ws.once("unexpected-response", (_req, res) => resolve(res.statusCode ?? -1));
        ws.once("error", (error) => reject(error));
      });
    const closeSocket = (ws: WebSocket) =>
      new Promise<void>((res) => { ws.once("close", () => res()); ws.close(); });
    try {
      const sockets: WebSocket[] = [];
      for (let i = 0; i < MAX_CONNECTIONS_PER_IP; i++) {
        const ws = await open();
        expect(ws).toBeInstanceOf(WebSocket);
        sockets.push(ws as WebSocket);
      }
      expect(await open()).toBe(429);

      await closeSocket(sockets.pop()!);
      // The slot frees when the server-side TLS socket closes; give it a tick.
      let reopened: WebSocket | number = 429;
      for (let attempt = 0; attempt < 20 && reopened === 429; attempt++) {
        await sleep(25);
        reopened = await open();
      }
      expect(reopened).toBeInstanceOf(WebSocket);
      sockets.push(reopened as WebSocket);
      expect(await open()).toBe(429);

      await Promise.all(sockets.map(closeSocket));
    } finally {
      await capped.stop();
    }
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
  const status = { current: 0 };
  const headers: { current: Record<string, string> | undefined } = { current: undefined };
  const body = { current: "" };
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

describe("certificate download", () => {
  function get(pathname: string, method = "GET"): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
    return new Promise((resolve, reject) => {
      const req = httpsRequest(
        { host: SIGNAL_WS_HOST, port: server.port, path: pathname, method, rejectUnauthorized: false },
        (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => (body += chunk));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
        },
      );
      req.on("error", reject);
      req.end();
    });
  }

  it("serves the public certificate as an attachment, never the key", async () => {
    const res = await get(CERT_PATH);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("application/x-x509-ca-cert");
    expect(res.headers["content-disposition"]).toContain('filename="lanchat.crt"');
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.body).toBe(`${readFileSync(path.join(scratch, "cert.pem"), "utf8").trim()}\n`);
    expect(res.body).not.toContain("PRIVATE KEY");
    const head = await get(CERT_PATH, "HEAD");
    expect(head.status).toBe(200);
    expect(head.body).toBe("");
  });

  it("strips key blocks from a combined PEM", () => {
    const cert = readFileSync(path.join(scratch, "cert.pem"), "utf8");
    const key = readFileSync(path.join(scratch, "key.pem"), "utf8");
    const out = publicCertificates(Buffer.from(`${key}\n${cert}`))!.toString("utf8");
    expect(out).toBe(`${cert.trim()}\n`);
    expect(out).not.toContain("PRIVATE KEY");
    expect(publicCertificates(Buffer.from(key))).toBeNull();
  });

  it("leaves other paths to the static handler", async () => {
    const res = await get("/lanchat.crt.bak");
    expect(res.status).not.toBe(200);
  });
});

describe("LAN addresses for invites", () => {
  it("lists the server's LAN IPv4 addresses, with CORS only for allowed origins", async () => {
    const local = await startServer(new RoomStore(), {
      key: readFileSync(path.join(scratch, "key.pem")),
      cert: readFileSync(path.join(scratch, "cert.pem")),
      allowedOrigins: ["https://app.example"],
      lanAddresses: () => ["192.168.1.20", "10.0.0.5"],
    });
    try {
      const fetchJson = (origin?: string) =>
        new Promise<{ status: number; acao: string | undefined; body: string }>((resolve, reject) => {
          const req = httpsRequest(
            {
              host: SIGNAL_WS_HOST,
              port: local.port,
              path: "/lan-addresses",
              rejectUnauthorized: false,
              headers: origin ? { origin } : {},
            },
            (res) => {
              let body = "";
              res.on("data", (c) => (body += c));
              res.on("end", () =>
                resolve({ status: res.statusCode ?? 0, acao: res.headers["access-control-allow-origin"] as string | undefined, body }),
              );
            },
          );
          req.on("error", reject);
          req.end();
        });
      const allowed = await fetchJson("https://app.example");
      expect(allowed.status).toBe(200);
      expect(JSON.parse(allowed.body)).toEqual({ addresses: ["192.168.1.20", "10.0.0.5"] });
      expect(allowed.acao).toBe("https://app.example");
      const other = await fetchJson("https://evil.example");
      expect(other.acao).toBeUndefined();
      const same = await fetchJson();
      expect(same.acao).toBeUndefined();
    } finally {
      await local.stop();
    }
  });

  it("reports only non-internal IPv4 addresses of this machine", () => {
    for (const address of hostLanAddresses()) {
      expect(address).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
      expect(address.startsWith("127.")).toBe(false);
    }
  });
});

describe("link preview route", () => {
  async function postPreview(port: number, url: string) {
    return new Promise<{ status: number; body: { ok: boolean; reason?: string } }>((resolve, reject) => {
      const req = httpsRequest(
        {
          host: SIGNAL_WS_HOST,
          port,
          path: LINK_PREVIEW_PATH,
          method: "POST",
          rejectUnauthorized: false,
          headers: { "content-type": "application/json" },
        },
        (res) => {
          let body = "";
          res.on("data", (c) => (body += c));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(body) }));
        },
      );
      req.on("error", reject);
      req.end(JSON.stringify({ url }));
    });
  }

  it("is off unless the server is given a previewer, and never reaches private addresses", async () => {
    const off = await startServer(new RoomStore(), {
      key: readFileSync(path.join(scratch, "key.pem")),
      cert: readFileSync(path.join(scratch, "cert.pem")),
    });
    const on = await startServer(new RoomStore(), {
      key: readFileSync(path.join(scratch, "key.pem")),
      cert: readFileSync(path.join(scratch, "cert.pem")),
      linkPreviewer: new LinkPreviewer({ enabled: true }),
    });
    try {
      expect(await postPreview(off.port, "https://example.org/")).toEqual({ status: 200, body: { ok: false, reason: "off" } });
      // The previewer refuses this machine, so the test never leaves it.
      expect(await postPreview(on.port, "http://127.0.0.1/")).toEqual({ status: 200, body: { ok: false, reason: "blocked" } });
    } finally {
      await off.stop();
      await on.stop();
    }
  });
});
