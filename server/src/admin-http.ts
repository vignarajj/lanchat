// The admin's HTTPS endpoints (0.9), and the public settings every page
// reads. Answers are JSON. Calls that change something need a JSON body from
// an allowed origin, so another web page cannot make them for the person.

import type { IncomingMessage, ServerResponse } from "node:http";
import type { CertificateStatus, JoinAddress } from "./certificate.ts";
import { networkInterfaces } from "node:os";
import type { AdminAuth, AdminResult } from "./admin.ts";
import type { Room, RoomChange, RoomStore } from "./rooms.ts";

export const CONFIG_PATH = "/config";
export const ADMIN_PREFIX = "/admin/";
const ROOMS_PATH = "/admin/rooms";
const ROOM_PATH = "/admin/room";
const ROOM_DELETE_PATH = "/admin/room/delete";
const PEOPLE_PATH = "/admin/people";
const PEOPLE_RESET_PATH = "/admin/people/reset";
/** Largest request body: room settings, later a small logo. */
const BODY_MAX = 100_000;

export interface AdminHttpOptions {
  auth: AdminAuth;
  managedTls?: boolean;
  /** Is this request from the server computer itself? */
  isLocal?: (req: IncomingMessage) => boolean;
  /** One line per sign-in problem; never the passcode. */
  log?: (line: string) => void;
  /** How the server certificate stands, shown to the signed-in admin. */
  certificate?: () => CertificateStatus | undefined;
  /** The addresses people open the app at, and whether the certificate names each; shown to the signed-in admin. */
  addresses?: () => JoinAddress[];
}

const plain = (address: string): string => address.replace(/^::ffff:/, "").replace(/%.*$/, "");

/**
 * The server computer: loopback, or one of its own addresses (a browser on it
 * may well use the LAN address). A forwarded request is never local, since a
 * proxy on the same computer makes everyone look it.
 */
export function isLocalRequest(
  req: IncomingMessage,
  own: string[] = Object.values(networkInterfaces())
    .flat()
    .map((iface) => iface?.address ?? ""),
): boolean {
  if (req.headers.forwarded !== undefined || req.headers["x-forwarded-for"] !== undefined) return false;
  const address = plain(req.socket.remoteAddress ?? "");
  if (address === "") return false;
  return address === "::1" || address.startsWith("127.") || own.some((mine) => plain(mine) === address);
}

const pathOf = (req: IncomingMessage): string => (req.url ?? "/").split("?")[0]!;

export function isAdminRequest(req: IncomingMessage): boolean {
  const path = pathOf(req);
  // /admin and /admin/ are the admin's page, which the app draws; only the calls under /admin/ are the API.
  if (req.method === "GET" && path === ADMIN_PREFIX) return false;
  return path === CONFIG_PATH || path.startsWith(ADMIN_PREFIX);
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!(req.headers["content-type"] ?? "").includes("application/json")) {
    return Promise.reject(new HttpError(415, "bad-request", "send JSON"));
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      // Stop keeping it, but read to the end so that the refusal arrives.
      if (size <= BODY_MAX) chunks.push(chunk);
    });
    req.on("error", reject);
    req.on("end", () => {
      if (size > BODY_MAX) return reject(new HttpError(413, "bad-request", "too much to send"));
      try {
        const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object");
        resolve(value as Record<string, unknown>);
      } catch {
        reject(new HttpError(400, "bad-request", "that was not JSON"));
      }
    });
  });
}

const STATUS: Record<string, number> = {
  "bad-passcode": 400,
  wrong: 401,
  locked: 429,
  "not-set-up": 409,
  "already-set-up": 409,
  "bad-code": 400,
  "bad-request": 400,
  "no-room": 404,
  "discovery-off": 409,
  "room-exists": 409,
  "room-capacity": 409,
};

function unwrap(result: AdminResult): { token: string } {
  if (result.ok) return { token: result.token };
  throw new HttpError(STATUS[result.code] ?? 400, result.code, result.message, result.retryAfterMs);
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** The fields of a room change, each of the right type or the request is refused. */
function roomChange(body: Record<string, unknown>): RoomChange {
  const change: RoomChange = {};
  const bad = new HttpError(400, "bad-request", "that is not a room setting");
  for (const key of ["name", "passcode"] as const) {
    const value = body[key];
    if (value === undefined) continue;
    if (value !== null && typeof value !== "string") throw bad;
    change[key] = value;
  }
  for (const key of ["visible", "locked"] as const) {
    const value = body[key];
    if (value === undefined) continue;
    if (typeof value !== "boolean") throw bad;
    change[key] = value;
  }
  return change;
}

const bearer = (req: IncomingMessage): string => /^Bearer ([0-9a-f]{1,128})$/.exec(req.headers.authorization ?? "")?.[1] ?? "";

export interface AdminHttpContext extends AdminHttpOptions {
  /** The origin rule the signaling socket uses. */
  originAllowed: (req: IncomingMessage) => boolean;
  headers: Readonly<Record<string, string>>;
  rooms: RoomStore;
  /** Someone signed out, or a passcode change signed others out. */
  signInsChanged: () => void;
  /** The nearby-rooms list is switched on. */
  discovery: boolean;
  roomChanged: (room: Room) => void;
  roomDeleted: (room: Room) => void;
  /** A name was reset: these connected sessions were its people's. */
  sessionsReset: (peerIds: string[]) => void;
  /** The file size limit changed: everyone in a room is told. */
  limitsChanged: () => void;
}

export async function handleAdmin(req: IncomingMessage, res: ServerResponse, ctx: AdminHttpContext): Promise<void> {
  const origin = req.headers.origin;
  const allowed = ctx.originAllowed(req);
  // The Vite dev page is another origin: answer it, and only it, with CORS.
  const cors = origin && allowed
    ? {
        "access-control-allow-origin": origin,
        "access-control-allow-headers": "authorization, content-type",
        "access-control-allow-methods": "GET, POST",
        vary: "origin",
      }
    : {};
  const reply = (status: number, body?: unknown): void => {
    res.writeHead(status, {
      ...ctx.headers,
      ...cors,
      "cache-control": "no-store",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };

  const path = pathOf(req);
  const local = (ctx.isLocal ?? isLocalRequest)(req);
  const address = plain(req.socket.remoteAddress ?? "unknown");
  const log = ctx.log ?? (() => {});
  try {
    if (req.method === "OPTIONS") return reply(allowed ? 204 : 403);
    if (!allowed) throw new HttpError(403, "origin", "this page may not call the server");

    if (req.method === "GET") {
      if (path === CONFIG_PATH) {
        return reply(200, { admin: true, ...(ctx.managedTls ? { managedTls: true } : {}), setUp: ctx.auth.isSetUp, canSetUp: !ctx.auth.isSetUp && local, ...ctx.auth.branding, maxFileBytes: ctx.auth.maxFileBytes });
      }
      if (path === "/admin/session" || path === ROOMS_PATH || path === PEOPLE_PATH) {
        if (!ctx.auth.verify(bearer(req))) throw new HttpError(401, "signed-out", "sign in again");
        if (path === PEOPLE_PATH) return reply(200, { people: ctx.rooms.adminPeople() });
        if (path === ROOMS_PATH) return reply(200, { rooms: ctx.rooms.adminRooms(), discovery: ctx.discovery, certificate: ctx.certificate?.(), addresses: ctx.addresses?.() ?? [] });
        return reply(200, { ok: true });
      }
      throw new HttpError(404, "not-found", "no such address");
    }
    if (req.method !== "POST") throw new HttpError(405, "bad-request", "use GET or POST");

    const body = await readBody(req);
    if (path === "/admin/setup") {
      if (!local) throw new HttpError(403, "not-local", "set the first passcode on the server computer");
      const done = unwrap(ctx.auth.setup(text(body.passcode)));
      log(`admin passcode set from ${address}`);
      return reply(200, done);
    }
    if (path === "/admin/login") {
      const result = ctx.auth.login(text(body.passcode), address, local);
      if (!result.ok) log(`admin sign-in refused for ${address}: ${result.code}`);
      return reply(200, unwrap(result));
    }

    const token = bearer(req);
    if (!ctx.auth.verify(token)) throw new HttpError(401, "signed-out", "sign in again");
    if (path === "/admin/logout") {
      ctx.auth.logout(token);
      ctx.signInsChanged();
      return reply(200, { ok: true });
    }
    if (path === "/admin/branding") {
      if (!ctx.auth.setBranding({ name: body.name, logo: body.logo })) {
        throw new HttpError(400, "bad-request", "use a name of up to 30 characters and a PNG, JPEG or WebP logo");
      }
      return reply(200, ctx.auth.branding);
    }
    if (path === "/admin/files") {
      if (!ctx.auth.setMaxFileBytes(body.maxFileBytes)) {
        throw new HttpError(400, "bad-request", "that is not one of the file size limits");
      }
      ctx.limitsChanged();
      return reply(200, { maxFileBytes: ctx.auth.maxFileBytes });
    }
    if (path === ROOMS_PATH) {
      const code = text(body.code).trim().toUpperCase();
      const name = text(body.name).trim();
      const made = ctx.rooms.createRoom(code === "" ? undefined : code, name === "" ? undefined : name);
      if (!made.ok) throw new HttpError(STATUS[made.code] ?? 400, made.code, made.message);
      return reply(200, { code: made.room.code });
    }
    if (path === ROOM_PATH) {
      const change = roomChange(body);
      if (change.visible && !ctx.discovery) {
        throw new HttpError(409, "discovery-off", "the operator has turned off the nearby-rooms list");
      }
      const done = ctx.rooms.updateRoom(text(body.code), change);
      if (!done.ok) throw new HttpError(STATUS[done.code] ?? 400, done.code, done.message);
      ctx.roomChanged(done.room);
      return reply(200, { ok: true });
    }
    if (path === ROOM_DELETE_PATH) {
      const room = ctx.rooms.removeRoom(text(body.code));
      if (!room) throw new HttpError(404, "no-room", "there is no room with that code");
      ctx.roomDeleted(room);
      return reply(200, { ok: true });
    }
    if (path === PEOPLE_RESET_PATH) {
      const sessions = ctx.rooms.resetName(text(body.name).trim());
      if (!sessions) throw new HttpError(404, "not-found", "nobody has that name");
      log(`a PIN was reset from ${address}`);
      ctx.sessionsReset(sessions);
      return reply(200, { ok: true });
    }
    if (path === "/admin/passcode") {
      const result = ctx.auth.change(token, text(body.current), text(body.next), address, local);
      log(result.ok ? `admin passcode changed from ${address}` : `admin passcode change refused for ${address}: ${result.code}`);
      // A wrong current passcode is not a signed-out session.
      if (!result.ok && result.code === "wrong") throw new HttpError(403, "wrong", result.message);
      const done = unwrap(result);
      ctx.signInsChanged();
      return reply(200, done);
    }
    throw new HttpError(404, "not-found", "no such address");
  } catch (error) {
    if (error instanceof HttpError) {
      return reply(error.status, {
        error: error.code,
        message: error.message,
        ...(error.retryAfterMs !== undefined ? { retryAfterMs: error.retryAfterMs } : {}),
      });
    }
    log(`admin request failed: ${(error as Error).message}`);
    return reply(500, { error: "failed", message: "the server could not do that" });
  }
}
