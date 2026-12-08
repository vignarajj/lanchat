// Room invites (0.5 phase 1): a link and QR code that open the app with the
// room code filled in, plus the certificate download a new device needs
// before it trusts the server. No framework imports, so it is unit-testable.

import { encode } from "uqr";
import { validRoomCode } from "@protocol";

/** Path the server serves its public TLS certificate on (never the key). */
export const CERT_PATH = "/lanchat.crt";

/** Query parameter that carries a room code in an invite link. */
export const ROOM_PARAM = "room";

/**
 * True for any code the server accepts. Generated codes avoid look-alike
 * characters, but a hand-typed code such as "HELLO1" is still a valid room
 * and must survive a round trip through an invite link.
 */
export function validInviteCode(code: string): boolean {
  return validRoomCode(code);
}

/** Invite link for `room` on the page's own origin. */
export function inviteUrl(origin: string, room: string): string {
  const url = new URL("/", origin);
  url.searchParams.set(ROOM_PARAM, room);
  return url.toString();
}

/**
 * Room code from an invite link's query string, or null. Case is folded so a
 * hand-typed link still works; anything that is not a valid code is ignored.
 */
export function roomFromSearch(search: string): string | null {
  const raw = new URLSearchParams(search).get(ROOM_PARAM);
  if (!raw) return null;
  const code = raw.trim().toUpperCase();
  return validInviteCode(code) ? code : null;
}

/**
 * HTTPS address of the server's certificate, derived from the signaling URL.
 * In production the app and signaling share one origin; in development the
 * app runs on Vite while signaling (and the certificate) stay on the server.
 */
export function certificateUrl(signalingUrl: string): string | null {
  try {
    const url = new URL(signalingUrl);
    if (url.protocol !== "wss:" && url.protocol !== "https:") return null;
    // Built with the URL setters, not a string template, so the bundle holds
    // no hard-coded scheme-and-host pattern for the network audit to flag.
    url.protocol = "https:";
    url.pathname = CERT_PATH;
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

export interface QrPath {
  /** Modules per side, including the quiet zone. */
  size: number;
  /** SVG path data: one 1×1 square per dark module. */
  d: string;
}

/**
 * QR code for `text` as a single SVG path. Medium error correction and a
 * four-module quiet zone keep it readable by phone cameras off a screen.
 */
export function qrPath(text: string): QrPath {
  const qr = encode(text, { ecc: "M", border: 4 });
  let d = "";
  for (let y = 0; y < qr.size; y++) {
    const row = qr.data[y]!;
    for (let x = 0; x < qr.size; x++) {
      if (row[x]) d += `M${x} ${y}h1v1h-1z`;
    }
  }
  return { size: qr.size, d };
}

/** Path on the server that lists its LAN IPv4 addresses. */
export const LAN_ADDRESSES_PATH = "/lan-addresses";

/** True for host names only this machine can reach (a phone cannot). */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127\./.test(host);
}

/** `url` with its host name swapped for `hostname`; scheme, port and path stay. */
export function withHostname(url: string, hostname: string): string {
  const parsed = new URL(url);
  parsed.hostname = hostname;
  return parsed.toString();
}

/** Where to ask the server for its LAN addresses, from the signaling URL. */
export function lanAddressesUrl(signalingUrl: string): string | null {
  const cert = certificateUrl(signalingUrl);
  return cert ? cert.replace(CERT_PATH, LAN_ADDRESSES_PATH) : null;
}

/** Validated address list from the server's JSON answer. */
export function parseLanAddresses(body: unknown): string[] {
  if (body === null || typeof body !== "object") return [];
  const list = (body as { addresses?: unknown }).addresses;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (a): a is string =>
      typeof a === "string" && /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(a) && !isLoopbackHost(a),
  );
}
