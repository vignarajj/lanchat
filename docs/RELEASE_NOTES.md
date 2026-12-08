# LAN Chat 0.4.0 — release notes

Pilot candidate. See `docs/RELEASE_READINESS.md` for the authorization
checklist and `docs/OPERATOR_RUNBOOK.md` for installation.

The version is still 0.4.0. The first pilot candidate was `e8dc8a3`
(2026-12-04). The changes listed under "Changes since the first pilot
candidate" landed after it. They pass the automated suite and CI, but the
device acceptance runs have not been repeated on them.

## Included

- Room-code join with versioned signaling, duplicate-tab takeover by
  persistent profile id, bounded reconnect and explicit room-lost UX.
- Durable direct chat: IndexedDB history, delivery states, retry/dedupe,
  unread counts, drafts, ephemeral typing, light/dark/system themes,
  per-chat/all JSON export and clear-history controls.
- Direct and group file transfer: consent before bytes, 25 MiB cap, 16 KiB
  chunks, bounded backpressure, SHA-256 integrity, quota-safe completion and
  retry-from-zero.
- Creator-hosted groups of 3–5 with immutable membership, host relay
  sequencing, per-recipient delivery and file consent, host-end/unavailable
  lifecycle.
- Room-scoped photo statuses: JPEG/PNG input, local compression to ≤1 MiB,
  optional 120-character caption, 24-hour expiry, late-join requests while
  the author is online, keyboard/touch viewer.
- Single-origin production bundle with `/health`, versioned `BUILD.json`,
  dependency license inventory and operator/rollback runbook.

## Changes since the first pilot candidate

Fixes that affect pilot users:

- Direct (1:1) file offers reach the receiver again. Since the phase 4
  groups change, the direct file manager had not been receiving frames
  (`68fcd05`).
- A member-authored group file now reaches members who accept a few
  seconds late. The author waits for every answer or for the offer window
  to close, and the host pauses and resumes the author with a new
  `group-file-flow` frame. Only a recipient that keeps the author paused
  for 10 s fails, as "slow recipient" (`80ce12e`).
- The host's own copy of a relayed group file now counts toward "N/N
  recipients complete" (`79516e0`).
- A failed peer connection is torn down and rebuilt with backoff (1 s to
  15 s) while the peer stays in the room (`f349fb5`).
- The join form defaults to the page's own origin, so a server on a custom
  `PORT` works. It no longer shows "Connecting…" before a join or after
  Leave (`f349fb5`).
- The false "dropped frame for another conversation" notice on every join
  is gone (`f349fb5`).

Performance:

- File sends are paced at 24 MiB/s, and progress updates are limited to
  one every 100 ms. This removes 2–4 s stalls and most IndexedDB reads
  during a transfer. A 20 MiB direct transfer takes about 1.3 s
  (`72b7874`).

Server:

- Hardening: a 64 KiB signaling frame cap (close code 1009) and at most 16
  open signaling sockets per IP (HTTP 429 beyond that). Static responses
  carry Content-Security-Policy, `Referrer-Policy: no-referrer` and
  `X-Frame-Options: DENY`. The pre-paint theme script is allowed by its
  SHA-256 hash, not `'unsafe-inline'` (`f2d088a`).
- The 1009 close now reaches the client instead of a bare 1006 (`faa71df`).
- The frame throttle counts violating 10 s windows, as documented, instead
  of single frames. One burst gets one `throttled` warning and the socket
  stays open. The fifth violating window closes the socket with 1008
  (`4a68574`).

Interface and project:

- Black/white redesign with coloured accents. Incoming files show an offer
  card instead of a modal, and "New code" generates a room code
  (`68fcd05`).
- MIT license, included in the bundle (`39e179f`). CI runs the test suite,
  typecheck, svelte-check, build, audits and packaging on every push to
  main (`afdf94c`, `c8e8b45`).

## Upgrade notes

- IndexedDB schema is v4. Upgrades from v1/v2/v3 are additive. Do not
  downgrade to a build that cannot read v4.
- Keep the app origin (scheme, hostname, port) stable. Changing it makes
  existing local history unreachable.
- Rooms are in-memory and are lost on server restart. Clients reconnect for
  up to 30 seconds, then offer manual retry.
- Export all chats before upgrading a pilot profile.
- Reload every open tab after upgrading the server, so that each tab runs
  the app from the same bundle. With mixed versions, group-file relays lose
  the new flow control, and a slow member can fail as before.

## Known issues and limits

- Storage is best-effort on the qualified devices; eviction is possible.
- No offline delivery, read receipts, host migration, background delivery
  guarantee, or authenticated identity.
- Group host must stay connected and can read group content.
- Status expiry is a local retention rule; saved copies cannot be revoked.
- More than 16 open tabs from one IP address are refused until one closes.
- Edge, Firefox and Safari are unverified. Five-peer tests used the Mac,
  Pixel 3 and headless Chrome profiles rather than five physical devices.
- The Pixel WebView became unresponsive under repeated CDP automation; the
  30-minute soak uses the Mac and four headless Chrome profiles.
- The redesign, the group-file flow control and the late-accept fix were
  checked in headless Chromium on the Mac only, not on the Pixel.
