// LAN Chat signaling server — Phase 0.
//
// One HTTPS port serves both the WSS signaling endpoint for `ws` and the
// static contents of spike/www, so pilot devices only need one trusted
// origin. Responsibilities (and nothing more): room codes, roster,
// heartbeat, and SDP/ICE relay routing. Payload traffic must never appear
// on this process; the spike pages enforce that contract over DataChannels.

import { createHash, randomBytes } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { createServer as createHttps, type Server as HttpsServer } from "node:https";
import { networkInterfaces } from "node:os";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { createCompressor, isCompressible, pickEncoding } from "./compress.ts";
import { RoomStore, type Identity, type PendingRequest, type Room } from "./rooms.ts";
import { verifyProof } from "./people.ts";
import { handleAdmin, isAdminRequest, type AdminHttpOptions } from "./admin-http.ts";
import { LINK_PREVIEW_PATH, LinkPreviewer } from "./link-preview.ts";
import {
  DISCOVERY_BATCH_MS,
  REQUEST_TTL_MS,
  FRAME_LIMIT,
  RELAY_FRAME_LIMIT,
  FRAME_VIOLATION_LIMIT,
  FRAME_WINDOW_MS,
  MAX_CONNECTIONS_PER_IP,
  MAX_FRAME_BYTES,
  PROTOCOL_VERSION,
  joinProofText,
  parseClientMessage,
  type ClientMessage,
  type RequestOutcome,
  type ServerMessage,
} from "./protocol.ts";

const HEARTBEAT_MS = 15_000;
const HEARTBEAT_MISSES = 2;
const SWEEP_MS = 10_000;
/**
 * After a protocol error (e.g. a frame over maxPayload) ws has already queued
 * a close frame with the reason code. Over TLS that write may still be
 * buffered, so terminating at once can drop it and the client sees 1006
 * instead of 1009. Give it this long to flush; a well-behaved client answers
 * the close well before then.
 */
const CLOSE_FLUSH_MS = 1_000;

interface Client {
  id: string;
  socket: WebSocket;
  /** Sent to this connection alone; join and ask-to-join sign it. */
  challenge: string;
  misses: number;
  /** Timestamps of data frames inside the current throttle window. */
  frameTimes: number[];
  /** Timestamps of data frames other than relays inside the current window. */
  controlTimes: number[];
  /** Windows in which the client exceeded the frame limit. */
  throttleViolations: number;
  /**
   * End of the current violating window. Frames dropped before this time
   * belong to a violation already counted and warned about.
   */
  throttledUntil: number;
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
  // pdf.js image decoders under /pdfjs/wasm/.
  ".wasm": "application/wasm",
};

/** Sent on every static response, HTML or not, including errors. */
const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  // No page opened from this one (or opening it) shares its window; the app opens none.
  "cross-origin-opener-policy": "same-origin",
  // The app uses none of these, so nothing injected into it may either.
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=()",
} as const;

/** Inline `<script>` blocks (no `src`), in document order. */
const INLINE_SCRIPT = /<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script\s*>/gi;

/**
 * CSP `'sha256-…'` sources for every inline script in `html`. Browsers hash
 * the script text after the HTML parser normalizes newlines, so CRLF is
 * folded to LF first. Empty inline scripts are skipped.
 */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const match of html.matchAll(INLINE_SCRIPT)) {
    const text = match[1]!.replace(/\r\n?/g, "\n");
    if (text.length === 0) continue;
    hashes.push(`'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`);
  }
  return hashes;
}

/**
 * Content-Security-Policy for an HTML document. Scripts are same-origin
 * only, plus the exact inline scripts the document carries (the pre-paint
 * theme script in app/index.html), allowed by hash — never 'unsafe-inline'.
 * The hash is computed from the bytes being served, so a rebuilt bundle can
 * never drift from its policy. Inline styles stay allowed: Svelte writes
 * style attributes for sizes and progress bars, and styles cannot run code.
 * Images allow data: (avatars, favicon) and blob: (status photos).
 */
export function contentSecurityPolicy(html: string, aiOrigins: readonly string[] = []): string {
  const scriptSrc = ["'self'", ...inlineScriptHashes(html)].join(" ");
  // The operator's AI_ORIGINS, already validated (server/src/ai-origins.ts).
  // Empty leaves the policy byte-identical to what it was before AI assist.
  const connectSrc = ["'self'", "wss:", ...aiOrigins].join(" ");
  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    `connect-src ${connectSrc}`,
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/**
 * Serves a static bundle with an SPA fallback. Rejects traversal. Exported
 * for tests. Unknown extension-less paths resolve to index.html so the
 * Svelte app owns its client-side routes.
 */
export function serveStatic(rootDir: string = staticRoot, options: { aiOrigins?: readonly string[] } = {}) {
  const aiOrigins = options.aiOrigins ?? [];
  const compress = createCompressor();
  const sendFile = (target: string, accept: string | undefined, res: ServerResponse): void => {
    const full = path.join(rootDir, target);
    Promise.all([readFile(full), stat(full)])
      .then(async ([body, info]) => {
        const ext = path.extname(target).toLowerCase();
        const isHtml = ext === ".html";
        // Vite puts a content hash in every name under assets/, so those
        // files never change and a returning visitor need not ask again.
        const hashed = path.relative(rootDir, full).startsWith(`assets${path.sep}`);
        const compressible = isCompressible(ext, body.length);
        const encoding = compressible ? pickEncoding(accept) : null;
        const payload = encoding ? await compress(body, info, encoding) : body;
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          "content-type": MIME[ext] ?? "application/octet-stream",
          "cache-control": isHtml ? "no-cache" : hashed ? "public, max-age=31536000, immutable" : "public, max-age=3600",
          ...(compressible ? { vary: "accept-encoding" } : {}),
          ...(encoding ? { "content-encoding": encoding, "content-length": payload.length } : {}),
          ...(isHtml ? { "content-security-policy": contentSecurityPolicy(body.toString("utf8"), aiOrigins) } : {}),
        });
        res.end(payload);
      })
      .catch(() => {
        if (path.extname(target) === "" && target !== "index.html") {
          sendFile("index.html", accept, res);
        } else {
          res.writeHead(404, SECURITY_HEADERS).end("not found");
        }
      });
  };
  return (req: IncomingMessage, res: ServerResponse): void => {
    const filePath = (req.url ?? "/").split("?")[0]!;
    if (filePath.includes("..")) {
      res.writeHead(400, SECURITY_HEADERS).end("bad path");
      return;
    }
    const target = filePath.endsWith("/") || filePath === "/" ? "index.html" : filePath.replace(/^\/+/, "");
    sendFile(target, req.headers?.["accept-encoding"], res);
  };
}

/** Public path of the server certificate, for installing trust on a new device. */
export const CERT_PATH = "/lanchat.crt";

/**
 * Path that lists the server's LAN IPv4 addresses. A browser on the server
 * machine often opens the app as https://localhost, which a phone cannot
 * reach; the invite dialog swaps in one of these addresses instead.
 */
export const LAN_ADDRESSES_PATH = "/lan-addresses";

/**
 * Which device a connection comes from, for "one device, one user". An IPv4 address inside an IPv6 one is
 * the IPv4 address, and everything this computer reaches itself by (loopback, its own LAN addresses) is one
 * device. No address, no device. Two phones that sit behind one shared address look like one device.
 */
export function deviceKey(remote: string | undefined, own: readonly string[]): string | undefined {
  if (!remote) return undefined;
  const address = remote.toLowerCase().replace(/^::ffff:/, "");
  if (address === "::1" || address.startsWith("127.") || own.includes(address)) return "this-computer";
  return address;
}

/** A self-assigned 169.254.x.x address: no other device can reach this computer there. */
export const isLinkLocal = (address: string): boolean => address.startsWith("169.254.");

/** Non-internal IPv4 addresses of this machine, in interface order, without self-assigned ones. */
export function hostLanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const iface of list ?? []) {
      if (iface.family === "IPv4" && !iface.internal && !isLinkLocal(iface.address) && !out.includes(iface.address)) out.push(iface.address);
    }
  }
  return out;
}

function isCertificateRequest(req: IncomingMessage): boolean {
  const pathname = (req.url ?? "/").split("?")[0];
  return pathname === CERT_PATH && (req.method === "GET" || req.method === "HEAD");
}

/**
 * Serves the server's own certificate: the public half that every TLS client
 * already receives in the handshake, never the private key. Phones install it
 * to trust the pilot server (docs/OPERATOR_RUNBOOK.md, device setup). Sent as
 * an attachment so the browser hands it to the OS certificate installer.
 */
export function sendCertificate(res: ServerResponse, cert: Buffer): void {
  const body = publicCertificates(cert);
  if (!body) {
    res.writeHead(404, SECURITY_HEADERS).end("no certificate");
    return;
  }
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    "content-type": "application/x-x509-ca-cert",
    "content-disposition": 'attachment; filename="lanchat.crt"',
    "cache-control": "no-cache",
    "content-length": body.length,
  });
  res.end(res.req.method === "HEAD" ? undefined : body);
}

const PEM_CERTIFICATE = /-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+?-----END CERTIFICATE-----/g;

/**
 * Only the CERTIFICATE blocks of a PEM file. An operator may point CERT_DIR
 * at a combined PEM that also holds the private key; that block must never
 * leave the server, so anything that is not a certificate is dropped.
 */
export function publicCertificates(pem: Buffer): Buffer | null {
  const blocks = pem.toString("utf8").match(PEM_CERTIFICATE);
  return blocks ? Buffer.from(`${blocks.join("\n")}\n`, "utf8") : null;
}

export interface ServerOptions {
  /** PEM material produced by scripts/gen-certs.sh. */
  key: Buffer;
  cert: Buffer;
  /**
   * What /lanchat.crt hands out for a device to trust. With a local authority this is the authority's
   * certificate, so it stays the same when the server certificate is renewed; absent, the server
   * certificate itself.
   */
  trustCert?: Buffer;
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
  /** Open sockets per remote address; defaults to MAX_CONNECTIONS_PER_IP. */
  maxConnectionsPerIp?: number;
  /** LAN addresses reported to the invite dialog; tests inject fixed ones. */
  lanAddresses?: () => string[];
  /** Serve only this DNS name when using operator-managed TLS. */
  joinHost?: string;
  /** Link previews (POST /link-preview). Absent means switched off. */
  linkPreviewer?: LinkPreviewer;
  /**
   * Nearby-rooms list (0.6). Defaults to on; false refuses `discover` and
   * `room-visible`, so nothing about any room is ever shown to non-members.
   */
  roomDiscovery?: boolean;
  /** Admin sign-in and settings (0.9). Absent: no admin, anyone makes rooms. */
  admin?: AdminHttpOptions;
  /**
   * One device, one user: a second person from an address that is already in the room is refused with
   * `address-in-use`. Set ONE_USER_PER_IP=on to opt in. The library
   * default is off, because tests put many people on one address.
   */
  onePerDevice?: boolean;
}

export interface RunningServer {
  httpsServer: HttpsServer;
  port: number;
  stop: () => Promise<void>;
  /** Starts using a renewed certificate for new connections; open ones are not cut. */
  setCertificate: (key: Buffer, cert: Buffer, trustCert?: Buffer) => void;
}

let nextPeerId = 0;

const DISABLED_PREVIEWS = new LinkPreviewer({ enabled: false });

export function startServer(store: RoomStore, options: ServerOptions): Promise<RunningServer> {
  return new Promise((resolve, reject) => {
    const staticHandler = options.staticHandler ?? serveStatic();
    let trustCert = options.trustCert ?? options.cert;
    const hostMatches = (req: IncomingMessage): boolean => {
      if (!options.joinHost) return true;
      const port = req.socket.localPort;
      const host = req.headers.host?.toLowerCase();
      return host === options.joinHost + ":" + port || (port === 443 && host === options.joinHost);
    };
    const httpsServer = createHttps({
      key: options.key,
      cert: options.cert,
    }, (req, res) => {
      if (!hostMatches(req)) {
        res.writeHead(421, SECURITY_HEADERS).end("Use the configured LAN Chat hostname.");
        return;
      }
      if (isCertificateRequest(req)) {
        if (options.joinHost) {
          res.writeHead(404, SECURITY_HEADERS).end("No local certificate installation.");
          return;
        }
        sendCertificate(res, trustCert);
        return;
      }
      if ((req.url ?? "/").split("?")[0] === LINK_PREVIEW_PATH) {
        (options.linkPreviewer ?? DISABLED_PREVIEWS).handle(req, res);
        return;
      }
      if ((req.url ?? "/").split("?")[0] === LAN_ADDRESSES_PATH && req.method === "GET") {
        // The Vite dev page is cross-origin to this server: allow exactly the
        // origins the signaling socket allows, nothing wider.
        const origin = req.headers.origin;
        const cors = origin && originAllowed(req) ? { "access-control-allow-origin": origin, vary: "origin" } : {};
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          ...cors,
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        res.end(JSON.stringify({ addresses: options.joinHost ? [options.joinHost] : (options.lanAddresses ?? hostLanAddresses)() }));
        return;
      }
      if (isAdminRequest(req)) {
        // Without an admin there is still a config to answer, so the app
        // never takes its own page for one.
        if (!options.admin) {
          res.writeHead(200, { ...SECURITY_HEADERS, "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify({ admin: false }));
          return;
        }
        void handleAdmin(req, res, {
          ...options.admin,
          managedTls: !!options.joinHost,
          originAllowed,
          headers: SECURITY_HEADERS,
          rooms: store,
          discovery: roomDiscovery,
          roomChanged: broadcastState,
          roomDeleted: endRoom,
          sessionsReset: resetSessions,
          limitsChanged: () => store.all().forEach(broadcastState),
          // A sign-in that ended takes its owner controls with it.
          signInsChanged: () => store.roomsWithAdmins().forEach(broadcastState),
        });
        return;
      }
      staticHandler(req, res);
    });

    // noServer: we own the upgrade so the per-IP cap can refuse a handshake
    // before ws accepts it. maxPayload closes oversized frames with 1009.
    const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
    const clients = new Map<string, Client>();
    const roomDiscovery = options.roomDiscovery ?? true;
    /** Sockets that asked for the nearby-rooms list and have not joined a room. */
    const discovering = new Set<string>();
    let lastRoomsJson = "";
    let roomsTimer: ReturnType<typeof setTimeout> | null = null;

    // Per-IP cap. A slot is held from upgrade until the underlying TLS socket
    // closes, which covers failed handshakes and normal/abnormal ws closes.
    const maxPerIp = options.maxConnectionsPerIp ?? MAX_CONNECTIONS_PER_IP;
    const openPerIp = new Map<string, number>();
    httpsServer.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const ip = req.socket.remoteAddress ?? "unknown";
      const open = openPerIp.get(ip) ?? 0;
      if (open >= maxPerIp) {
        socket.on("error", () => socket.destroy());
        socket.end(
          "HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
          () => socket.destroy(),
        );
        return;
      }
      openPerIp.set(ip, open + 1);
      socket.once("close", () => {
        const left = (openPerIp.get(ip) ?? 1) - 1;
        if (left <= 0) openPerIp.delete(ip);
        else openPerIp.set(ip, left);
      });
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
    });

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

    /**
     * The nearby-rooms list changes whenever a room's roster or controls do.
     * Updates are coalesced, and nothing is sent when the list is unchanged.
     */
    const markRoomsDirty = (): void => {
      if (!roomDiscovery || discovering.size === 0 || roomsTimer) return;
      roomsTimer = setTimeout(() => {
        roomsTimer = null;
        const json = JSON.stringify({ type: "rooms", rooms: store.listing() });
        if (json === lastRoomsJson) return;
        lastRoomsJson = json;
        for (const id of discovering) {
          const target = clients.get(id);
          if (target && target.socket.readyState === target.socket.OPEN) target.socket.send(json);
        }
      }, DISCOVERY_BATCH_MS);
      roomsTimer.unref();
    };

    /** Room controls state goes to every live peer whenever it may have changed. */
    const broadcastState = (room: Room): void => {
      const maxFileBytes = options.admin?.auth.maxFileBytes;
      broadcast(room, {
        type: "room",
        ...store.state(room),
        discovery: roomDiscovery,
        ...(maxFileBytes !== undefined ? { maxFileBytes } : {}),
      });
      markRoomsDirty();
    };

    const leaveRoom = (id: string): void => {
      const removed = store.remove(id);
      if (removed?.changed) {
        markRoomsDirty();
        broadcast(removed.room, { type: "peers", peers: store.liveRoster(removed.room) });
        broadcastState(removed.room);
      }
    };

    /** The room is deleted: tell everyone in it and disconnect them. */
    const endRoom = (room: Room): void => {
      for (const peerId of room.peers.keys()) {
        const target = clients.get(peerId);
        if (!target) continue;
        send(target, { type: "error", code: "room-deleted", message: "the room was deleted" });
        target.socket.close(4003, "room deleted");
      }
      markRoomsDirty();
    };

    /** The admin reset these people's PIN: they leave, and are asked to choose a new one to come back. */
    const resetSessions = (peerIds: readonly string[]): void => {
      for (const peerId of peerIds) {
        const target = clients.get(peerId);
        leaveRoom(peerId);
        if (!target) continue;
        send(target, { type: "error", code: "pin-reset", message: "the admin reset your name; choose a new PIN to join again" });
        target.socket.close(4003, "pin reset");
      }
    };

    /**
     * The browser behind a join or a request to join, once its signature over this
     * connection's challenge checks out; null when it does not.
     */
    const identityOf = (
      client: Client,
      kind: "join" | "ask",
      target: string,
      message: { pid?: string; key?: string; signature?: string; pin?: string; newPin?: string },
    ): Identity | null => {
      const { pid, key, signature, pin, newPin } = message;
      if (pid === undefined || key === undefined || signature === undefined) return null;
      if (!verifyProof(key, signature, joinProofText(kind, client.challenge, target, pid))) return null;
      return { key, ...(pin !== undefined ? { pin } : {}), ...(newPin !== undefined ? { newPin } : {}) };
    };

    const refuseIdentity = (client: Client): void =>
      send(client, { type: "error", code: "identity-invalid", message: "this browser could not prove who it is; reload the page" });

    /** Tell every member a request is over, so their prompts close and they see who decided. */
    const resolveForMembers = (
      room: Room | undefined,
      request: PendingRequest,
      outcome: RequestOutcome,
      by?: string,
    ): void => {
      if (!room) return;
      broadcast(room, {
        type: "join-request-resolved",
        id: request.id,
        outcome,
        ...(by !== undefined ? { by } : {}),
      });
    };

    /** Withdraw whatever this socket asked for (it cancelled, joined, or went away). */
    const dropRequest = (id: string): void => {
      const dropped = store.cancelRequest(id);
      if (dropped) resolveForMembers(dropped.room, dropped.request, "cancelled");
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
      if (!hostMatches(req) || !originAllowed(req)) {
        socket.close(1008, "origin not allowed");
        return;
      }
      const id = `p${nextPeerId++}`;
      const nowMs = () => store.clock();
      const client: Client = {
        id,
        socket,
        challenge: randomBytes(32).toString("base64url"),
        misses: 0,
        frameTimes: [],
        controlTimes: [],
        throttleViolations: 0,
        throttledUntil: 0,
      };
      clients.set(id, client);
      send(client, { type: "challenge", challenge: client.challenge });

      socket.on("message", (data) => {
        // Throttle (plan §9 1.2): sliding window, drop + warn, close on
        // repeat abuse. Protocol-level pings/pongs are not counted here.
        // A burst counts once: the first dropped frame opens a violating
        // window of FRAME_WINDOW_MS, and frames dropped inside it are
        // discarded silently. Only FRAME_VIOLATION_LIMIT such windows close
        // the socket.
        if (socket.readyState !== socket.OPEN) return;
        const t = nowMs();
        // True when this frame is over `limit` for the window: it is refused, and a burst counts
        // once.
        const refuse = (times: number[], limit: number): boolean => {
          const recent = times.filter((ts) => t - ts < FRAME_WINDOW_MS);
          times.length = 0;
          times.push(...recent);
          if (times.length < limit) return false;
          if (t < client.throttledUntil) return true;
          client.throttledUntil = t + FRAME_WINDOW_MS;
          client.throttleViolations += 1;
          send(client, {
            type: "error",
            code: "throttled",
            message: "too many messages; slow down",
          });
          if (client.throttleViolations >= FRAME_VIOLATION_LIMIT) {
            // close() queues the 1008 behind the warning; terminate only if
            // the client never answers it.
            socket.close(1008, "throttled");
            setTimeout(() => socket.terminate(), CLOSE_FLUSH_MS).unref();
          }
          return true;
        };
        // Everything is held to the relay allowance; frames that are not relays also to FRAME_LIMIT,
        // once they have been read.
        if (refuse(client.frameTimes, RELAY_FRAME_LIMIT)) return;
        client.frameTimes.push(t);

        let parsed: ClientMessage | null;
        try {
          parsed = parseClientMessage(JSON.parse(data.toString()));
        } catch {
          parsed = null;
        }
        if (parsed && parsed.type !== "relay") {
          if (refuse(client.controlTimes, FRAME_LIMIT)) return;
          client.controlTimes.push(t);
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
          const identity = identityOf(client, "join", parsed.room, parsed);
          if (!identity) {
            refuseIdentity(client);
            return;
          }
          discovering.delete(id);
          dropRequest(id);
          const result = store.join(parsed.room, id, parsed.nick, parsed.pid, {
            identity,
            ...(parsed.passcode !== undefined ? { passcode: parsed.passcode } : {}),
            ...(parsed.admit !== undefined ? { admit: parsed.admit } : {}),
            ...(parsed.creator ? { creator: true } : {}),
            ...(parsed.admin !== undefined ? { adminToken: parsed.admin } : {}),
            address: req.socket.remoteAddress ?? "",
            ...(options.onePerDevice
              ? (() => {
                  const device = deviceKey(req.socket.remoteAddress, (options.lanAddresses ?? hostLanAddresses)());
                  return device !== undefined ? { device } : {};
                })()
              : {}),
          });
          if (!result.ok) {
            send(client, { type: "error", code: result.code, message: result.message });
            return;
          }
          for (const evictedId of result.takeover?.evictedIds ?? []) {
            const evicted = clients.get(evictedId);
            if (evicted) {
              send(evicted, {
                type: "session-taken",
                message: "you joined from another tab or browser",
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
          const joinedRoom = store.roomOf(parsed.room)!;
          broadcast(joinedRoom, { type: "peers", peers: result.peers }, id);
          broadcastState(joinedRoom);
          // A member who arrives late still sees the requests waiting for an answer.
          for (const waiting of store.pendingFor(parsed.room)) {
            send(client, { type: "join-request", id: waiting.id, nick: waiting.nick });
          }
          return;
        }
        if (parsed.type === "leave") {
          leaveRoom(id);
          return;
        }
        if (parsed.type === "room-lock" || parsed.type === "room-passcode") {
          const outcome =
            parsed.type === "room-lock"
              ? store.setLocked(id, parsed.locked)
              : store.setPasscode(id, parsed.passcode);
          if (!outcome.ok) {
            send(client, { type: "error", code: outcome.code, message: outcome.message });
            return;
          }
          broadcastState(outcome.room);
          return;
        }
        if (parsed.type === "room-name" || parsed.type === "room-visible") {
          if (parsed.type === "room-visible" && parsed.visible && !roomDiscovery) {
            send(client, {
              type: "error",
              code: "discovery-off",
              message: "the operator has turned off the nearby-rooms list",
            });
            return;
          }
          const outcome =
            parsed.type === "room-name"
              ? store.setName(id, parsed.name)
              : store.setVisible(id, parsed.visible);
          if (!outcome.ok) {
            send(client, { type: "error", code: outcome.code, message: outcome.message });
            return;
          }
          broadcastState(outcome.room);
          return;
        }
        if (parsed.type === "pin-change") {
          const result = store.changePin(id, parsed.pin, parsed.newPin, req.socket.remoteAddress ?? "");
          if (result === null) send(client, { type: "error", code: "not-in-room", message: "join a room to change your PIN" });
          else send(client, { type: "pin-changed", result });
          return;
        }
        if (parsed.type === "room-admin") {
          const claimed = store.claimAdmin(id, parsed.admin);
          if (claimed) broadcastState(claimed);
          return;
        }
        if (parsed.type === "discover") {
          if (!roomDiscovery) {
            send(client, {
              type: "error",
              code: "discovery-off",
              message: "the operator has turned off the nearby-rooms list",
            });
            return;
          }
          if (store.find(id)) {
            send(client, { type: "error", code: "in-room", message: "leave the room before browsing rooms" });
            return;
          }
          const json = JSON.stringify({ type: "rooms", rooms: store.listing() });
          // With nobody else listening, "last sent" is stale (updates are not
          // tracked then), so the newcomer's list becomes the baseline.
          if (discovering.size === 0) lastRoomsJson = json;
          discovering.add(id);
          // The newcomer gets the current list at once, whether or not it changed.
          client.socket.send(json);
          return;
        }
        if (parsed.type === "request-join") {
          if (!roomDiscovery) {
            send(client, {
              type: "error",
              code: "discovery-off",
              message: "the operator has turned off the nearby-rooms list",
            });
            return;
          }
          if (store.find(id)) {
            send(client, { type: "error", code: "in-room", message: "leave the room before asking to join another" });
            return;
          }
          const identity = identityOf(client, "ask", parsed.listing, parsed);
          if (!identity) {
            refuseIdentity(client);
            return;
          }
          const asked = store.requestJoin(parsed.listing, id, parsed.nick, parsed.pid, req.socket.remoteAddress ?? "", identity);
          if (!asked.ok) {
            send(client, { type: "error", code: asked.code, message: asked.message });
            return;
          }
          send(client, { type: "request-sent", id: asked.request.id, ttlMs: REQUEST_TTL_MS });
          broadcast(asked.room, { type: "join-request", id: asked.request.id, nick: asked.request.nick });
          return;
        }
        if (parsed.type === "request-cancel") {
          dropRequest(id);
          return;
        }
        if (parsed.type === "request-decide") {
          const decided = store.decide(id, parsed.id, parsed.approve);
          if (!decided.ok) {
            send(client, { type: "error", code: decided.code, message: decided.message });
            return;
          }
          const decider = store.find(id)?.peer.nick;
          resolveForMembers(decided.room, decided.request, decided.outcome, decider);
          const requester = clients.get(decided.request.requesterId);
          if (requester) {
            if (decided.outcome === "approved" && decided.token !== undefined) {
              send(requester, {
                type: "request-approved",
                id: decided.request.id,
                room: decided.room.code,
                token: decided.token,
              });
            } else if (decided.outcome === "denied" || decided.outcome === "closed") {
              send(requester, { type: "request-denied", id: decided.request.id, reason: decided.outcome });
            }
          }
          return;
        }
        if (parsed.type === "room-delete") {
          const outcome = store.deleteRoom(id);
          if (!outcome.ok) {
            send(client, { type: "error", code: outcome.code, message: outcome.message });
            return;
          }
          endRoom(outcome.room);
          return;
        }
        if (parsed.type === "room-remove") {
          const outcome = store.removePeer(id, parsed.peer);
          if (!outcome.ok) {
            send(client, { type: "error", code: outcome.code, message: outcome.message });
            return;
          }
          const target = clients.get(parsed.peer);
          if (target) {
            send(target, {
              type: "error",
              code: "removed",
              message: "the room owner removed you from this room",
            });
            target.socket.close(4003, "removed");
          }
          broadcast(outcome.room, { type: "peers", peers: store.liveRoster(outcome.room) });
          broadcastState(outcome.room);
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
        discovering.delete(id);
        dropRequest(id);
        leaveRoom(id);
        clients.delete(id);
      });
      socket.on("error", () => {
        if (socket.readyState === socket.CLOSING) {
          setTimeout(() => socket.terminate(), CLOSE_FLUSH_MS).unref();
        } else {
          socket.terminate();
        }
      });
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
      const changed = store.sweep();
      if (changed.length > 0) markRoomsDirty();
      for (const ended of store.expireRequests()) {
        resolveForMembers(ended.room, ended.request, ended.outcome);
        const requester = clients.get(ended.request.requesterId);
        if (requester) send(requester, { type: "request-denied", id: ended.request.id, reason: ended.outcome });
      }
      for (const room of changed) {
        const live = store.roomOf(room.code);
        if (live) {
          broadcast(live, { type: "peers", peers: store.liveRoster(live) });
          broadcastState(live);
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
        setCertificate: (key, cert, trust) => {
          httpsServer.setSecureContext({ key, cert });
          trustCert = trust ?? cert;
        },
        stop: async () => {
          clearInterval(heartbeat);
          clearInterval(sweeper);
          if (roomsTimer) clearTimeout(roomsTimer);
          wss.clients.forEach((ws) => ws.terminate());
          await new Promise<void>((res) => wss.close(() => res()));
          httpsServer.closeAllConnections();
          await new Promise<void>((res) => httpsServer.close(() => res()));
        },
      });
    });
  });
}
