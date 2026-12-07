# LAN Chat 0.4.0 — release notes

Pilot candidate. See `docs/RELEASE_READINESS.md` for the authorization
checklist and `docs/OPERATOR_RUNBOOK.md` for installation.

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
- Server hardening: 64 KiB signaling frame cap (close code 1009), at most
  16 open signaling sockets per IP (HTTP 429 beyond that), and
  Content-Security-Policy, `Referrer-Policy: no-referrer` and
  `X-Frame-Options: DENY` on static responses. The pre-paint theme script
  is allowed by its SHA-256 hash, not `'unsafe-inline'`.

## Upgrade notes

- IndexedDB schema is v4. Upgrades from v1/v2/v3 are additive. Do not
  downgrade to a build that cannot read v4.
- Keep the app origin (scheme, hostname, port) stable. Changing it makes
  existing local history unreachable.
- Rooms are in-memory and are lost on server restart. Clients reconnect for
  up to 30 seconds, then offer manual retry.
- Export all chats before upgrading a pilot profile.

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