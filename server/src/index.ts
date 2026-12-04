// LAN Chat signaling server — Phase 0.
//
// One HTTPS port serves both the WSS signaling endpoint for `ws` and the
// static contents of spike/www, so pilot devices only need one trusted
// origin. Responsibilities (and nothing more): room codes, roster,
// heartbeat, and SDP/ICE relay routing. Payload traffic must never appear
// on this process; the spike pages enforce that contract over DataChannels.

import { readFile } from "node:fs/promises";
import { createServer as createHttps, type Server as HttpsServer } from "node:https";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { RoomStore, type Room } from "./rooms.ts";
import {
  FRAME_LIMIT,
  FRAME_VIOLATION_LIMIT,
  FRAME_WINDOW_MS,
  PROTOCOL_VERSION,
  parseClientMessage,
  type ClientMessage,
  type ServerMessage,
} from "./protocol.ts";

const HEARTBEAT_MS = 15_000;
const HEARTBEAT_MISSES = 2;
const SWEEP_MS = 10_000;

interface Client {
  id: string;
  socket: WebSocket;
  misses: number;
  /** Timestamps of data frames inside the current throttle window. */
  frameTimes: number[];
  /** Windows in which the client exceeded the frame limit. */
  throttleViolations: number;
  throttleWarned: boolean;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const staticRoot = path.join(here, "..", "..", "spike", "www");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
};

/**
 * Serves a static bundle with an SPA fallback. Rejects traversal. Exported
 * for tests. Unknown extension-less paths resolve to index.html so the
 * Svelte app owns its client-side routes.
 */
export function serveStatic(rootDir: string = staticRoot) {
  const sendFile = (target: string, res: ServerResponse): void => {
    readFile(path.join(rootDir, target))
      .then((body) => {
        const ext = path.extname(target).toLowerCase();
        res.writeHead(200, {
          "content-type": MIME[ext] ?? "application/octet-stream",
          "x-content-type-options": "nosniff",
          "cache-control": ext === ".html" ? "no-cache" : "public, max-age=3600",
        });
        res.end(body);
      })
      .catch(() => {
        if (path.extname(target) === "" && target !== "index.html") {
          sendFile("index.html", res);
        } else {
          res.writeHead(404).end("not found");
        }
      });
  };
  return (req: IncomingMessage, res: ServerResponse): void => {
    const filePath = (req.url ?? "/").split("?")[0]!;
    if (filePath.includes("..")) {
      res.writeHead(400).end("bad path");
      return;
    }
    const target = filePath.endsWith("/") || filePath === "/" ? "index.html" : filePath.replace(/^\/+/, "");
    sendFile(target, res);
  };
}

export interface ServerOptions {
  /** PEM material produced by scripts/gen-certs.sh. */
  key: Buffer;
  cert: Buffer;
  staticHandler?: (req: IncomingMessage, res: ServerResponse) => void;
  /** Overrides keep the heartbeat/sweep timers honest in fast tests. */
  heartbeatMs?: number;
  sweepMs?: number;
  /** Fixed port for the operator-facing entrypoint; tests keep 0 (ephemeral). */
  port?: number;
  /**
   * Extra browser origins allowed to open the signaling socket. Same-origin
   * traffic (the single-8443 contract) is always allowed; the Vite dev server
   * origin is added here during development.
   */
  allowedOrigins?: string[];
}

export interface RunningServer {
  httpsServer: HttpsServer;
  port: number;
  stop: () => Promise<void>;
}

let nextPeerId = 0;

export function startServer(store: RoomStore, options: ServerOptions): Promise<RunningServer> {
  return new Promise((resolve, reject) => {
    const httpsServer = createHttps({
      key: options.key,
      cert: options.cert,
    }, options.staticHandler ?? serveStatic());

    const wss = new WebSocketServer({ server: httpsServer });
    const clients = new Map<string, Client>();

    const send = (client: Client, message: ServerMessage): void => {
      if (client.socket.readyState === client.socket.OPEN) {
        client.socket.send(JSON.stringify(message));
      }
    };

    const broadcast = (room: Room, message: ServerMessage, exceptId?: string): void => {
      for (const peer of room.peers.values()) {
        if (peer.alive && peer.id !== exceptId) {
          const client = clients.get(peer.id);
          if (client) send(client, message);
        }
      }
    };

    const leaveRoom = (id: string): void => {
      const removed = store.remove(id);
      if (removed?.changed) {
        broadcast(removed.room, { type: "peers", peers: store.liveRoster(removed.room) });
      }
    };

    /** Same-origin or explicitly allowed; absent Origin (non-browser) passes. */
    const originAllowed = (req: IncomingMessage): boolean => {
      const origin = req.headers.origin;
      if (!origin) return true;
      const host = req.headers.host;
      try {
        if (host && new URL(origin).host === host) return true;
      } catch {
        return false;
      }
      return (options.allowedOrigins ?? []).includes(origin);
    };

    wss.on("connection", (socket: WebSocket, req: IncomingMessage) => {
      if (!originAllowed(req)) {
        socket.close(1008, "origin not allowed");
        return;
      }
      const id = `p${nextPeerId++}`;
      const nowMs = () => store.clock();
      const client: Client = {
        id,
        socket,
        misses: 0,
        frameTimes: [],
        throttleViolations: 0,
        throttleWarned: false,
      };
      clients.set(id, client);

      socket.on("message", (data) => {
        // Throttle (plan §9 1.2): sliding window, drop + warn, terminate on
        // repeat abuse. Protocol-level pings/pongs are not counted here.
        const t = nowMs();
        client.frameTimes = client.frameTimes.filter((ts) => t - ts < FRAME_WINDOW_MS);
        if (client.frameTimes.length >= FRAME_LIMIT) {
          client.throttleViolations += 1;
          if (!client.throttleWarned) {
            client.throttleWarned = true;
            send(client, {
              type: "error",
              code: "throttled",
              message: "too many messages; slow down",
            });
          }
          if (client.throttleViolations >= FRAME_VIOLATION_LIMIT) {
            client.socket.terminate();
            return;
          }
          return;
        }
        client.frameTimes.push(t);
        client.throttleWarned = false;

        let parsed: ClientMessage | null;
        try {
          parsed = parseClientMessage(JSON.parse(data.toString()));
        } catch {
          parsed = null;
        }
        if (!parsed) {
          send(client, { type: "error", code: "bad-frame", message: "unrecognized message" });
          return;
        }
        if (parsed.type === "join") {
          if (parsed.pv !== PROTOCOL_VERSION) {
            send(client, {
              type: "error",
              code: "version-mismatch",
              message: `client speaks protocol v${parsed.pv}, server expects v${PROTOCOL_VERSION}`,
            });
            socket.close(4009, "version-mismatch");
            return;
          }
          const result = store.join(parsed.room, id, parsed.nick, parsed.pid);
          if (!result.ok) {
            send(client, { type: "error", code: result.code, message: result.message });
            return;
          }
          if (result.takeover) {
            const evicted = clients.get(result.takeover.evictedId);
            if (evicted) {
              send(evicted, {
                type: "session-taken",
                message: "another tab joined with your nick",
              });
              evicted.socket.close(4002, "session-taken");
            }
          }
          send(client, {
            type: "joined",
            ...result.self,
            room: parsed.room,
            peers: result.peers,
            serverTime: nowMs(),
          });
          broadcast(store.roomOf(parsed.room)!, { type: "peers", peers: result.peers }, id);
          return;
        }
        if (parsed.type === "leave") {
          leaveRoom(id);
          return;
        }
        // relay: connection setup only (sdp / ice)
        const outcome = store.route(id, parsed.to);
        const hit = store.find(id);
        const target = outcome === "delivered" ? clients.get(parsed.to) : undefined;
        if (outcome !== "delivered" || !target || !hit) {
          send(client, {
            type: "error",
            code: outcome,
            message: outcome === "unknown-peer" ? "no such peer" : "you are not in a room",
          });
          return;
        }
        send(target, {
          type: "relay",
          from: { id: client.id, nick: hit.peer.nick },
          kind: parsed.kind,
          payload: parsed.payload,
        });
      });

      socket.on("pong", () => { client.misses = 0; });
      socket.on("close", () => {
        leaveRoom(id);
        clients.delete(id);
      });
      socket.on("error", () => socket.terminate());
    });

    const heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS;
    const sweepMs = options.sweepMs ?? SWEEP_MS;

    const heartbeat = setInterval(() => {
      for (const client of clients.values()) {
        client.misses += 1;
        if (client.misses >= HEARTBEAT_MISSES) {
          client.socket.terminate();
          continue;
        }
        client.socket.ping();
      }
    }, heartbeatMs);

    const sweeper = setInterval(() => {
      for (const room of store.sweep()) {
        const live = store.roomOf(room.code);
        if (live) {
          broadcast(live, { type: "peers", peers: store.liveRoster(live) });
        }
      }
    }, sweepMs);

    httpsServer.once("error", reject);
    httpsServer.listen(options.port ?? 0, "0.0.0.0", () => {
      const address = httpsServer.address();
      if (!address || typeof address === "string") {
        reject(new Error("server did not bind a port"));
        return;
      }
      resolve({
        httpsServer,
        port: address.port,
        stop: async () => {
          clearInterval(heartbeat);
          clearInterval(sweeper);
          wss.clients.forEach((ws) => ws.terminate());
          await new Promise<void>((res) => wss.close(() => res()));
          httpsServer.closeAllConnections();
          await new Promise<void>((res) => httpsServer.close(() => res()));
        },
      });
    });
  });
}
