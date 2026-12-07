# Signaling protocol v1 — event inventory

Single source of truth: `server/src/protocol.ts` (shared with the app through
the `@protocol` alias). Payloads (chat, files, statuses) never traverse the
signaling channel — it routes connection setup only.

## Handshake

A join frame carries `pv` (protocol version). `pv` missing or not an integer →
`bad-frame`. Integer `pv !== PROTOCOL_VERSION (1)` → `version-mismatch` error
and the server closes the socket with code 4009.

Join may also carry an optional `pid` (persistent browser-profile id, 1–64
chars). It is additive to v1: a second tab in the same browser profile takes
over the older session even if the nickname changed. Clients that omit it
keep the original nick-based takeover. Payload frames (chat/files) are
documented separately in `payload-events.md`.

## Client → server

| Frame | Shape | Notes |
|---|---|---|
| join | `{type:'join', room, nick, pv, pid?}` | `room` exactly 6 chars `[A-Z0-9]`, `nick` 1–32 chars trimmed, optional `pid` 1–64 chars |
| leave | `{type:'leave'}` | drops the peer from its room |
| relay | `{type:'relay', to, kind:'sdp'\|'ice', payload}` | routed to `to` only if both peers share the room |

## Server → client

| Frame | Shape | Notes |
|---|---|---|
| joined | `{type:'joined', id, nick, room, peers, serverTime?}` | full roster incl. self; `serverTime` is the server wall clock for room-relative status expiry |
| peers | `{type:'peers', peers}` | roster delta broadcast on any membership change |
| relay | `{type:'relay', from:{id,nick}, kind, payload}` | setup traffic only |
| error | `{type:'error', code, message}` | see codes below |
| session-taken | `{type:'session-taken', message}` | this client was evicted by a duplicate-tab join |

## Error codes

| Code | Meaning | Connection effect |
|---|---|---|
| bad-frame | malformed JSON or unknown shape | error only; socket stays open |
| version-mismatch | join `pv` ≠ 1 | server closes socket (4009) |
| session-taken | another tab joined with the same nick | evicted client closed (4002) |
| room-full | room already has 5 peers | join rejected; client must stop and retry manually |
| room-capacity | server at MAX_ROOMS (200) limit | join rejected |
| bad-code | room code malformed | join rejected |
| unknown-peer | relay target not in the sender's room | error only |
| closed | sender is not in a room | error only |
| throttled | per-socket frame limit exceeded (120 frames / 10s) | frame dropped; one error per 10 s violating window; the 5th window closes the socket (1008) |

## Connection policy

- **Origin check:** same-host origins always allowed; absent `Origin` (for
  non-browser clients) allowed; anything else must appear in the server's
  `allowedOrigins` list (e.g. the Vite dev origin `https://localhost:5174`).
  Violations are closed with 1008 before registration.
- **Heartbeats:** server pings every 15s; a socket missing both responses is
  terminated and swept.
- **Duplicate tabs:** joining a room with a live nick — or with the same
  optional `pid` even under a different nick — takes over that seat. The old
  socket gets `session-taken` and is closed; the new join proceeds exactly as
  if the seat were free.
- **Rooms are in-memory:** a server restart loses every room. Clients see it
  as a transport loss and hit the ≤30s bounded reconnect window, ending in the
  manual-retry (room-lost) state per plan §9.
