// Validation for the nearby-rooms and join-request frames the server sends
// (0.6). The signaling server is trusted on a pilot LAN, but a frame that does
// not look right must never reach the interface: each parser returns null for
// a malformed frame and cleans free text (names, nicks) before it is shown.

import {
  DISCOVERY_LIST_MAX,
  NICK_MAX,
  ROOM_MAX_PEERS,
  ROOM_NAME_MAX,
  validRoomCode,
  type JoinRequestResolvedMessage,
  type RequestOutcome,
  type RoomListing,
} from "@protocol";

/** Control and bidirectional-override characters, which could spoof or break a label. */
const UNSAFE_TEXT = /[\u0000-\u001f\u007f‪-‮⁦-⁩]/g;

/** Free text from the server, made safe to show: no control or override characters, trimmed, cut to `max`. Null when nothing is left. */
export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = [...value.replace(UNSAFE_TEXT, "").trim()].slice(0, max).join("");
  return cleaned.length > 0 ? cleaned : null;
}

function id(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= 64 ? value : null;
}

const LIST_STATES = ["open", "full", "closed"] as const;

/** The listings in a `rooms` frame. Malformed entries are skipped; a frame with no list is rejected. */
export function parseRooms(frame: unknown): RoomListing[] | null {
  if (frame === null || typeof frame !== "object") return null;
  const rooms = (frame as { rooms?: unknown }).rooms;
  if (!Array.isArray(rooms)) return null;
  const out: RoomListing[] = [];
  for (const raw of rooms.slice(0, DISCOVERY_LIST_MAX)) {
    if (raw === null || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    const listingId = id(entry["id"]);
    const name = cleanText(entry["name"], ROOM_NAME_MAX);
    const count = entry["count"];
    const capacity = entry["capacity"];
    const state = entry["state"];
    if (!listingId || !name) continue;
    if (typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > ROOM_MAX_PEERS) continue;
    if (typeof capacity !== "number" || !Number.isInteger(capacity) || capacity < 1 || capacity > ROOM_MAX_PEERS) continue;
    if (!(LIST_STATES as readonly unknown[]).includes(state)) continue;
    out.push({ id: listingId, name, count, capacity, state: state as RoomListing["state"] });
  }
  return out;
}

/** `join-request`: someone is asking the room's members to let them in. */
export function parseJoinRequest(frame: unknown): { id: string; nick: string } | null {
  if (frame === null || typeof frame !== "object") return null;
  const f = frame as Record<string, unknown>;
  const requestId = id(f["id"]);
  const nick = cleanText(f["nick"], NICK_MAX);
  return requestId && nick ? { id: requestId, nick } : null;
}

const OUTCOMES: readonly RequestOutcome[] = ["approved", "denied", "cancelled", "expired", "closed"];

/** `join-request-resolved`: a request is over; `by` is the member who answered, when one did. */
export function parseResolved(frame: unknown): Omit<JoinRequestResolvedMessage, "type"> | null {
  if (frame === null || typeof frame !== "object") return null;
  const f = frame as Record<string, unknown>;
  const requestId = id(f["id"]);
  if (!requestId || !(OUTCOMES as readonly unknown[]).includes(f["outcome"])) return null;
  const by = f["by"] === undefined ? undefined : cleanText(f["by"], NICK_MAX);
  if (f["by"] !== undefined && by === null) return null;
  return { id: requestId, outcome: f["outcome"] as RequestOutcome, ...(by ? { by } : {}) };
}

/** `request-sent`: the request reached the room; `ttlMs` is how long it stays open. */
export function parseRequestSent(frame: unknown): { id: string; ttlMs: number } | null {
  if (frame === null || typeof frame !== "object") return null;
  const f = frame as Record<string, unknown>;
  const requestId = id(f["id"]);
  const ttl = f["ttlMs"];
  if (!requestId || typeof ttl !== "number" || !Number.isFinite(ttl) || ttl <= 0 || ttl > 3_600_000) return null;
  return { id: requestId, ttlMs: ttl };
}

/** `request-approved`: the room code and the one-time token to join with. */
export function parseRequestApproved(frame: unknown): { id: string; room: string; token: string } | null {
  if (frame === null || typeof frame !== "object") return null;
  const f = frame as Record<string, unknown>;
  const requestId = id(f["id"]);
  const token = id(f["token"]);
  if (!requestId || !token || !validRoomCode(f["room"])) return null;
  return { id: requestId, room: f["room"], token };
}

const DENIED_REASONS = ["denied", "expired", "closed"] as const;

/** `request-denied`: the request ended without a token. */
export function parseRequestDenied(frame: unknown): { id: string; reason: (typeof DENIED_REASONS)[number] } | null {
  if (frame === null || typeof frame !== "object") return null;
  const f = frame as Record<string, unknown>;
  const requestId = id(f["id"]);
  if (!requestId || !(DENIED_REASONS as readonly unknown[]).includes(f["reason"])) return null;
  return { id: requestId, reason: f["reason"] as (typeof DENIED_REASONS)[number] };
}
