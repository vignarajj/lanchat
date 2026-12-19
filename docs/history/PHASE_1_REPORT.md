# Phase 1 report — app/server foundation

Scope source: the original MVP plan (a Word document, no longer in the repository) §9 (1.1–1.3).
Status: **Complete — device acceptance PASS.** Evidence:
`results/phase1-acceptance.json`. Tracker: `docs/history/PLAN_STATUS.md`.

## 1. Delivered

**1.1 stack + shell** (`fa895d2`)
- pnpm workspace `[server, app]`; `@protocol` alias shares the wire contract —
  no duplicated types.
- App: Svelte 5 + Vite 7 + Tailwind 4, dark theme tokens (`app/src/app.css`),
  Chats / Groups / People nav shell (chat surfaces land in Phase 2+).
- Dev topology: signaling + spike on `:8443`, Vite app on `:5174` (same cert;
  `host: true` so LAN phones reach it; dev origins whitelisted in
  `server/run.ts`).

**1.2 protocol v1 + room hardening** (`fa895d2`)
- Versioned join: `pv` required; absent/non-integer = `bad-frame`, different
  integer = `version-mismatch` (close 4009).
- Duplicate-tab takeover: same-nick live join evicts the old seat →
  `session-taken` (close 4002) for the evicted tab.
- Per-socket sliding-window throttle (120 frames / 10 s, 5 strikes →
  terminate); origin policy (same-host always, absent Origin = non-browser OK,
  explicit allow-list otherwise, violation = close 1008); 200-room capacity.

**1.3 peer lifecycle + reconnect UX** (`fa895d2`, `666351f`)
- Perfect negotiation (polite = lower peer id), candidates buffered until the
  remote description, 60 s offer expiry, bounded reconnect: backoff 500 ms →
  5 s within a 30 s window → `dead` + manual retry.
- JoinCard shows every signaling state (`connecting / online / reconnecting /
  dead`) and every error code with fix-hint text; room-lost UX is explicit.

## 2. Verification

- `pnpm test` → **40/40** (server 25: takeover, throttle, origin, 2-room
  isolation, version gate, capacity; app 15: reconnect-window state machine,
  glare, offer TTL, candidate buffering).
- `pnpm typecheck` clean; `svelte-check` 0 errors / 0 warnings.

## 3. Device acceptance (real devices, room `P1ACPT`)

Fleet: Mac (macOS 27.2.1, Chrome 158 spike profile) ↔ Pixel 3 (Android 15,
Jelly WebView 140), both on `https://172.16.16.196:5174`, signaling
`wss://…:8443`.

| Plan §9 success criterion | Result |
|---|---|
| Create/join across two devices | PASS — both `online`, cross-device channel open |
| Reject invalid/full rooms | PASS — covered by tests (`bad-code`, `room-full`, `room-capacity`) |
| Two concurrent rooms isolated | PASS — covered by tests (cross-room spoof → `unknown-peer`) |
| Non-host recover within 30 s after short outage | PASS — kill → `reconnecting…` on both; restart → auto-rejoin by room code, channel open again |
| Server restart = explicit room-lost UX | PASS — outage beyond 30 s → `room lost` on both (Mac at the window boundary, 32.5 s); Leave → join (manual retry) → `online` |

Notes recorded honestly:
- Auto-rejoin recreates the room server-side (rooms stay in-memory by design);
  peer ids advance, roster rebuilds — plan-compliant since room death was
  redefined as "all members gone or host loss", not "restart".
- The app renders `self#id@room` through reconnecting/dead; `self` clears only
  via Leave, which returns the JoinCard for manual retry.
- Acceptance driver: `docs/history/drivers/accept1.mjs` (modes join/probe/leave/watch/rejoin);
  kill must use LISTEN-only `lsof` (a plain `:8443` match kills Chrome's own
  connections and force-reloads pages).

## 4. Bugs found during acceptance (fixed)

1. JoinCard submit button disabled on fresh pages (phase starts `connecting`)
   → only `reconnecting` disables now; `dead` stays clickable for retry
   (`666351f`).
2. Vite dev did not bind LAN interfaces (phone got `ERR_CONNECTION_REFUSED`)
   → `host: true` (`666351f`).
3. App-origin requests were closed by the origin policy (defaulting) →
   `server/run.ts` whitelists per-LAN dev origins (`c65e08e`).
4. Driver-side only: concatenated `setField` snippets redeclared `const el` →
   silently swallowed `SyntaxError` → fields never set; now IIFE per field.

## 5. Commits

`fa895d2` feat(phase1): versioned signaling, app shell, room hardening
`c65e08e` fix(app): dev split-origin defaults for ws url and allowed origins
`666351f` fix(app): joinable join button on fresh and dead states

## 6. Remaining for the MVP

Phases 2–6: durable direct messaging (IndexedDB, delivery, export), direct
file transfer with consent, groups (creator-hosted relay), 24 h photo
statuses, final qualify/package/pilot — see `docs/history/PLAN_STATUS.md`.
