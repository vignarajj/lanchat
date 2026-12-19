# Phase 2 report — durable direct messaging and core UI

Scope source: the original MVP plan (a Word document, no longer in the repository) §9 (2.1–2.3).
Status: **Complete — real-device acceptance PASS** (Mac + Pixel 3,
2026-12-04). Evidence: `results/phase2-device-acceptance.json`,
`results/phase2-phase3-checks.json`, `docs/payload-events.md`. Tracker:
`docs/history/PLAN_STATUS.md`.

## 1. Delivered

**2.1 versioned storage, identity, writes, ack, retry**
- IndexedDB `lanchat` v2 via `idb`: v1 creates `conversations` + `messages`;
  v2 adds `files`. Migration is additive/backward-readable; blocked and
  terminated connections surface in the UI instead of resetting data.
- Persistent local profile (`localStorage`): random profile id, 1–32 char
  nickname, emoji or sanitized JPEG/PNG avatar. Rename keeps the id.
- Direct conversation ids derive from the two persistent profile ids, not
  room codes or nicknames, so unrelated rooms cannot merge. Room code is
  metadata only.
- Outgoing messages are written transactionally before send. Receiver writes
  before acking. Ack timeout 10 s → failed; manual retry reuses the message
  id and sender sequence. Duplicate ids are idempotent and re-acked.
- Reload marks unacknowledged outgoing records failed (`interrupted`); there
  is no offline outbox and no automatic resend.

**2.2 chat UI**
- Responsive Chats / People / Settings shell; desktop list+detail, mobile
  list → chat with back navigation.
- Chat list with local name filter, unread badges, previews and timestamps;
  People picker starts a DM; direct channel state is shown separately from
  server roster presence.
- Composer: drafts persisted per conversation, Enter/Shift+Enter, disabled
  while the peer channel is closed, throttled ephemeral typing with expiry.
- Delivery indicators: pending / sent / delivered / failed + retry. No read
  receipts.
- Light / dark / system theme persisted as a small preference; reduced-motion
  and focus-visible styles included.

**2.3 export and clear**
- Versioned JSON export per chat and for all chats: conversations, messages
  and file **metadata** only; no bytes, no statuses.
- Clear per chat or all: confirmation dialog, cancels transfers, removes
  messages/files/drafts, preserves profile and theme. Delayed acks only patch
  existing records, so cleared records are not recreated.
- Storage failures (quota, blocked upgrade, denied open) are visible; a
  failed receiver write withholds the ack, so the sender never sees
  `delivered`.

**Protocol hardening (additive, v1)**
- Optional `pid` (persistent profile id) on `join`. A second tab in the same
  browser profile takes over even if the nickname changed; older clients
  omit it and keep nick-based takeover. See `docs/protocol-events.md`.

## 2. Verification

- `pnpm test`: **90/90** across 10 files. Phase 2 coverage includes
  persistence transactions, ack loss, reconnect/replay dedupe, sender
  ordering, unread reset, failed writes, export schema, clear-during-ack,
  draft restore, stale pending after reload, and storage-failure ack
  withholding.
- `pnpm typecheck` clean; `svelte-check` 0/0; `vite build` succeeds.
- Headless Chrome 158, two isolated browser profiles:
  - join → DM → receiver render → delivered ack: PASS;
  - reload restores acknowledged history: PASS;
  - light theme applies and persists: PASS;
  - clear-history confirmation removes conversation/messages: PASS;
  - zero console/runtime errors.

## 3. Real-device acceptance (Mac + Pixel 3)

Room `P23DEV`, signaling `wss://172.16.16.196:8443`, host-candidate
DataChannels over the pilot WiFi. Fleet: macOS Chrome/158 headless profile
and Pixel 3 (Android 15 LineageOS, Jelly WebView Chromium/140).

| Check | Result |
|---|---|
| 100 messages each way | PASS — 100 out / 100 in on both, 0 failed, 0 duplicate incoming ids |
| Export matches records | PASS — version 1, 200 messages, file metadata only, no blobs |
| Reload restores history | PASS — verified in the headless-browser pass and by storage counts |
| Clear/export data controls | PASS — clear removes records; profile/theme preserved |

## 4. Not run / pending

Keyboard-only and responsive visual matrices belong to Phase 6 and were not
claimed here. No file payloads, group actions or status UI were added in this
phase.