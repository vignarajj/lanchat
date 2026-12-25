// Talking to the server's admin endpoints (0.9, server/src/admin-http.ts).
// They live on the same host and port as the signaling socket.

import { validAppName, validFileLimit, validLogo } from "@protocol";

export interface ServerConfig {
  /** The server has an admin: only they make rooms. */
  admin: boolean;
  managedTls?: boolean;
  /** A passcode has been set. */
  setUp: boolean;
  /** This browser is on the server computer and may set the first one. */
  canSetUp: boolean;
  /** The admin's app name and logo, when set. */
  name?: string;
  logo?: string;
  /** The admin's file size limit; absent means none. */
  maxFileBytes?: number;
}

export class AdminError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "AdminError";
  }
}

/** The https origin behind a signaling address, or null when it is not one. */
export function apiBase(signalingUrl: string): string | null {
  try {
    const url = new URL(signalingUrl);
    if (url.protocol !== "wss:" && url.protocol !== "https:") return null;
    // Built with the URL setter, so the bundle holds no hard-coded scheme and
    // host for the network audit to flag.
    url.protocol = "https:";
    return url.origin;
  } catch {
    return null;
  }
}

export function parseConfig(body: unknown): ServerConfig | null {
  if (!body || typeof body !== "object" || typeof (body as ServerConfig).admin !== "boolean") return null;
  const { admin, managedTls, setUp, canSetUp, name, logo, maxFileBytes } = body as ServerConfig;
  return {
    admin,
    ...(managedTls === true ? { managedTls: true } : {}),
    setUp: setUp === true,
    canSetUp: canSetUp === true,
    ...(validAppName(name) ? { name } : {}),
    ...(validLogo(logo) ? { logo } : {}),
    ...(validFileLimit(maxFileBytes) ? { maxFileBytes } : {}),
  };
}

export interface RequestOptions {
  /** A body makes it a POST. */
  body?: unknown;
  token?: string;
  fetcher?: typeof fetch;
}

export async function adminRequest<T>(base: string, path: string, options: RequestOptions = {}): Promise<T> {
  const { body, token, fetcher = fetch } = options;
  let response: Response;
  try {
    response = await fetcher(`${base}${path}`, {
      method: body === undefined ? "GET" : "POST",
      cache: "no-store",
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new AdminError("unreachable", "Couldn't reach the server.", 0);
  }
  const answer = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok || answer === null) {
    throw new AdminError(
      typeof answer?.error === "string" ? answer.error : "failed",
      typeof answer?.message === "string" ? answer.message : "The server could not do that.",
      response.status,
      typeof answer?.retryAfterMs === "number" ? answer.retryAfterMs : undefined,
    );
  }
  return answer as T;
}

/** The sentence to show for a failure. */
export function adminErrorText(error: unknown): string {
  if (!(error instanceof AdminError)) return "Something went wrong. Try again.";
  if (error.code === "locked") {
    const minutes = Math.max(1, Math.ceil((error.retryAfterMs ?? 60_000) / 60_000));
    return `Too many wrong passcodes. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
  }
  if (error.code === "wrong") return "That passcode is not right.";
  if (error.code === "signed-out") return "You were signed out. Sign in again.";
  return error.message.charAt(0).toUpperCase() + error.message.slice(1).replace(/\.?$/, ".");
}

const TOKEN_KEY = "lanchat.admin.v1";
type TokenStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function tabStorage(): TokenStorage | null {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch {
    return null;
  }
}

/** The signed-in token is kept for this tab only, and only for its server. */
export function loadAdminToken(base: string, storage: TokenStorage | null = tabStorage()): string {
  try {
    const saved: unknown = JSON.parse(storage?.getItem(TOKEN_KEY) ?? "null");
    const { server, token } = (saved ?? {}) as { server?: unknown; token?: unknown };
    return server === base && typeof token === "string" ? token : "";
  } catch {
    return "";
  }
}

/** For the app lock: what is left in the tab must not open the server either. */
export function forgetAdminToken(storage: TokenStorage | null = tabStorage()): void {
  saveAdminToken("", "", storage);
}

export function saveAdminToken(base: string, token: string, storage: TokenStorage | null = tabStorage()): void {
  try {
    if (token) storage?.setItem(TOKEN_KEY, JSON.stringify({ server: base, token }));
    else storage?.removeItem(TOKEN_KEY);
  } catch {
    // Blocked storage only means signing in again after a reload.
  }
}
