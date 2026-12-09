# LAN Chat — plan status tracker

Source of truth: `lan_chat_package/LAN_Chat_MVP_Plan_Final.docx` (3 Dec 2026).
This file tracks execution status only; scope changes require a plan revision,
not an edit here.

| Phase | Work item | Ref | Status | Tests | Docs | Commit | Notes |
|---|---|---|---|---|---|---|---|
| 0 | 0.1 tooling + scope decisions recorded | 0.1 | Done | Yes | Yes (dec 0001) | a2a16ef | pnpm, Vitest, idb; Playwright deferred to P2 |
| 0 | 0.2 two-device spike harness + cert flow | 0.2 | Done | Yes (19/19) | Yes (runbook) | a2a16ef | Self-signed CA + user-CA install flow proven on Android |
| 0 | 0.2 device gate: 2-device 10/10 + 25 MiB | 0.2 | **Pass** | Yes (evidence) | Yes | 2dda0c0 | Mac↔Mac + Mac↔Pixel 3, both directions, host-only ICE holds |
| 0 | 0.3 five-peer relay gate (WAN off) | 0.3 | Pass (5-peer + failures); WAN-off cell NOT RUN | Yes (evidence) | Yes (report §6) | 5d3708b | relay 100×4 acked, 25 MiB×4 SHA match, 6th rejected, server-kill/rejoin, host-kill noticed. WAN-off: operator could not cut uplink; risk structurally mitigated, optional pf follow-up in report |
| 0 | 0.4 environment outcomes + fleet definition | 0.4 | **Pass** | Yes (gate3-sleep.json) | Yes (report §4–5) | 5068c60 | Sleep: DC survived 5-min screen-off, phone→Mac 100/100 post-wake; renderer death measured + recovery proven; AP isolation absent; firewall no prompts |
| 0 | 0.4 repo baseline: git, commands, review flow | 0.4 | Done | Yes | Yes (README) | a2a16ef | |
| 0 | Phase 0 report + re-estimate → review | §12 | Done — awaiting user review | — | Final | 5068c60 | docs/PHASE_0_REPORT.md: verdict PASS, one NOT-RUN cell documented, re-estimates final |
| 1 | 1.1 stack scaffold + theme/nav shell | 1.1 | Done | Yes (svelte-check 0/0, vitest) | Yes (README) | fa895d2 | Svelte 5 + Vite 7 + Tailwind 4, workspace [server, app], @protocol alias |
| 1 | 1.2 protocol v1 + room hardening | 1.2 | Done | Yes (25 server tests) | Yes (protocol-events.md) | fa895d2 | pv gate/version-mismatch, duplicate-tab takeover, throttle, origin policy, room-capacity |
| 1 | 1.3 peer lifecycle + reconnect UI | 1.3 | Done | Yes (15 app tests; 40/40 total) | Yes (README lifecycle) | fa895d2 | perfect negotiation, candidate buffering, offer TTL, bounded reconnect, JoinCard states |
| 1 | P1 device acceptance (2-device join + reconnect) | §9 | **Pass** | Yes (results/phase1-acceptance.json) | Yes (PHASE_1_REPORT.md §3) | 666351f | Mac + Pixel 3 in room P1ACPT: join online, kill→reconnecting→auto-rejoin inside 30s window, expiry→'room lost'→manual retry; dev split-origin fix c65e08e + JoinCard disabled-rule fix in same commit |
| 2 | Durable direct messaging + schema + export | P2 | **Done — device acceptance PASS** | Yes (90 unit + Mac/Pixel) | Yes (PHASE_2_REPORT.md, payload-events.md) | 4a324e8 | 100 each way, 0 failed/dupes; export 200 messages; IndexedDB v2, profile identity, ack/retry/dedupe, unread/drafts/typing, themes, clear; optional `pid` takeover |
| 3 | Direct file transfer + consent + integrity | P3 | **Done — device acceptance PASS** | Yes (90 unit + Mac/Pixel) | Yes (PHASE_3_REPORT.md, payload-events.md) | 4a324e8 | 25 MiB both ways; 20 probes during transfer p95 112 ms (Mac→Pixel) / 63 ms (Pixel→Mac); consent, bounds, backpressure, SHA-256, quota-safe completion |
| 4 | Groups + host relay + per-recipient delivery | P4 | **Done — 5-peer acceptance PASS** | Yes (102 unit + 5-peer run) | Yes (PHASE_4_REPORT.md, payload-events.md) | a57da78 | 5 peers × 100 messages, 0 failed/dupes; 25 MiB fanout to 4 recipients; p95 192 ms; host loss → unavailable ≤218 ms |
| 5 | Photo statuses (24h) | P5 | **Done — device acceptance PASS** | Yes (114 unit + Mac/Pixel) | Yes (PHASE_5_REPORT.md, payload-events.md) | e8dc8a3 | Publish/replace/late-join/expiry cleanup; 1 MiB compression; room-scoped direct fanout; schema v4 |
| 6 | Qualify, package, pilot, rollback rehearsal | P6 | **Pilot candidate — release authorization pending** | Yes (114 unit + audits + 30m soak) | Yes (PHASE_6_REPORT.md, OPERATOR_RUNBOOK.md, RELEASE_READINESS.md) | e8dc8a3 | Offline bundle + health; responsive/a11y PASS; 30m soak PASS; copied-profile rollback PASS; licenses/network audit clean |
| 6+ | Post-candidate fixes, hardening, CI | — | Done — automated only; device re-check pending | Yes (156 tests, CI green) | Yes (RELEASE_NOTES.md, RELEASE_READINESS.md, payload-events.md, protocol-events.md) | 4a68574 | Redesign; direct file routing restored; peer-pair recovery; transfer pacing; frame/socket caps + CSP; group-file relay flow control; throttle counts windows. Not re-run on Mac + Pixel |
| 0.5 | 1. QR join | ROADMAP_0.5 | Done — automated + browser check | Yes (171 tests) | Yes (README, OPERATOR_RUNBOOK §3) | bcd2b9a | Invite QR for `/?room=CODE`, certificate QR (`/lanchat.crt`), LAN address for localhost pages |
| 0.5 | 2. Room controls | ROADMAP_0.5 | Done — automated + browser check | Yes (199 tests) | Yes (protocol-events.md, payload-events.md, README, OPERATOR_RUNBOOK §7) | 796f8ac | Owner + 30 s grace handover, lock, hashed passcode with attempt limit, remove (4003), pinned announcement over DataChannels |
| 0.5 | 3. Offline delivery | ROADMAP_0.5 | Done — automated + browser check | Yes (208 tests) | Yes (payload-events.md, README, OPERATOR_RUNBOOK §7) | 5df3b39 | Direct text queued on the sender (`queued` state), flushed in order on the person's hello in any room, survives reload, cancellable, max 100 per person |
| 0.5 | 4. Emojis and stickers | ROADMAP_0.5 | Done — automated + browser check | Yes (221 tests) | Yes (payload-events.md, README) | 546f5b2 | Emoji picker (search, recents), 2 original SVG sticker packs, custom stickers from photos (≤48,000-char data URL, IndexedDB v5), optional `sticker` on msg/group-msg, large emoji-only messages |
| 0.5 | 5. Previews | ROADMAP_0.5 | Done — automated + browser check | Yes (236 tests) | Yes (README, OPERATOR_RUNBOOK §6, DEPENDENCIES.md) | 9cfff0d | Inline pictures, video and audio; pdf.js viewer (lazy chunk, local worker and `/pdfjs/` data, zoom, Save); Markdown via marked + DOMPurify (no script, forms, frames or remote images); SVG never previewed; 25 MiB cap unchanged |
| 0.5 | 6. Link preview cards | ROADMAP_0.5 | Done — automated + browser check (real internet and `LINK_PREVIEWS=off`) | Yes (271 tests) | Yes (payload-events.md, README, OPERATOR_RUNBOOK §2/§6/§7, RELEASE_READINESS) | a974e2b | First link in a message gets a card; server-side fetch with SSRF guards (public addresses only, ports 80/443, 3 redirects, 6 s, 512 KiB page, 1 MiB picture, 30/min, 4 at a time, 10 min cache); picture re-encoded ≤48,000 chars; plain card when offline/off/refused; receivers never fetch; host name always shown first; optional `link` on msg/group-msg |
| 0.5 | 7. Disappearing messages | ROADMAP_0.5 | Done — automated + browser check (fake clock, both sides) | Yes (282 tests) | Yes (payload-events.md, README, OPERATOR_RUNBOOK §4/§5/§7) | 9a61d38 | Direct chats: off/5 min/1 h/24 h/7 d per chat; timer notice queued and acked like text, higher version wins (ties: larger profile id); `ttl` on msg and file-offer; countdown from delivery; IndexedDB v6 `byExpiry` indexes, sweep at start-up and at the next deadline; tombstones stop resends reappearing; left out of export |
| 0.5 | 8. History move | ROADMAP_0.5 | Done — automated + browser check (QR move, file import) | Yes (295 tests) | Yes (payload-events.md, README, OPERATOR_RUNBOOK §4/§7) | 63b4a56 | Export carries profile (+ custom stickers for all chats); import merges in one transaction, skipping existing ids and disappearing records; profile taken over only by a browser with no chats; QR `/?room=CODE#move=SECRET` (fragment never sent), single use, 10 min; `move-request/start/chunk/done` over DataChannels, 16,000-char chunks, SHA-256 checked; page reloads after import; takeover banner now says tab or device |
| 0.5 | 9. 0.5.0 release | ROADMAP_0.5 | Done — automated + browser checks; device acceptance pending | Yes (296 tests) | Yes (RELEASE_NOTES, RELEASE_READINESS, OPERATOR_RUNBOOK, DEPENDENCIES) | 8812afb | Version 0.5.0 in all packages and the server default (guarded by a test); license report refreshed (136 entries, no copyleft); network audit PASS; `release/lanchat-0.5.0.tar.gz` extracted and verified 8/8 on a spare port; all phase browser checks re-run |
| 0.5+ | Emoji picker polish | — | Done — automated + browser check (desktop, phone, reduced motion) | Yes (309 tests) | Yes (README, RELEASE_NOTES) | 14d9f8d | Picker docks under the composer with a slide; category strip with scroll tracking; skin tones (hold / right click / Menu key, remembered per emoji); frequently-used row; phone keeps keyboard closed; no new dependency |
| 0.6 | A. Server: names, visibility, discovery | ROADMAP_0.6 | Done — automated + real-server smoke (`ROOM_DISCOVERY` on and off); no app screens yet | Yes (335 tests) | Yes (protocol-events.md, OPERATOR_RUNBOOK, RELEASE_NOTES) | 8a112b5 | Owner `room-name` / `room-visible`; `discover` returns `rooms` (id, name, count, capacity, state; no code, no nicks); coalesced 250 ms, capped at 50; `ROOM_DISCOVERY=off` and `/health`; protocol stays v1 — older client tolerance pinned by a test |
| 0.6 | B. Server: join requests | ROADMAP_0.6 | Done — automated (incl. mutation check) + real-server smoke (passcode room); no app screens yet | Yes (369 tests) | Yes (protocol-events.md, OPERATOR_RUNBOOK, RELEASE_NOTES) | 5dc6ede | `request-join` / `request-decide` / `request-cancel`; any member answers, first wins; single-use 60 s token replaces the passcode; 2 min expiry, 5 per room, 3 per address per min, 5 min denial cooldown; locked/full/removed refused; late members see waiting requests |
| 0.6 | C. Client: room controls | ROADMAP_0.6 | Done — automated + browser check (29 checks, owner/member/operator-off, phone width; phase 2 regression 30/30) | Yes (394 tests) | Yes (protocol-events.md, RELEASE_NOTES) | 824d22c | Owner switch + name field in People; "Listed" badge for members; `discovery` flag in the room state hides controls on an older server or `ROOM_DISCOVERY=off`; validated frames (`rooms-wire.ts`), `DiscoveryClient`, `decideRequest`, `admit` on join; footer wording fixed |
| 0.6 | D. Client: landing and approvals | ROADMAP_0.6 | Done — automated + multi-profile browser check (35 checks: list, ask, approve, decline + cooldown, withdraw, two members at once, closed room, operator off, phone width; regression phase 1 14/14, phase 2 30/30, phase C 29/29) | Yes (400 tests) | Yes (README, OPERATOR_RUNBOOK §7, RELEASE_NOTES) | fc6665d | `NearbyRooms` in the join form; approval banner for every member on every tab (replaces a separate People list); `join` with the token; "request-gone" is silent; devices and Pixel not yet checked |
| 0.6 | E. Verification and docs | ROADMAP_0.6 | Done — multi-profile browser run (23 checks: 5-request cap, per-address limit, withdraw on close, owner hand-over keeps the listing, passcode room, full room, removed person, name clash, real 2-minute expiry, last member leaves the list, list visible in under 1 s); regression phase 1 14/14, 2 30/30, C 29/29, D 35/35; 402 tests, tsc, svelte-check, network-audit, verify-bundle 8/8 | Yes (402 tests) | Yes (README, OPERATOR_RUNBOOK §7, RELEASE_NOTES, protocol-events) | be7ec8a | Found and fixed: a request under a member's name is now refused (`nick-taken`). Not checked: Pixel and other browsers, a real second device on the LAN. A landing page holds one extra connection (limit 16 per address) |
| 0.7 | Plan | AI_ASSIST_REPORT | Scope agreed (foundation + Improve my draft; Ollama + one cloud; `AI_ORIGINS` gate): `docs/ROADMAP_0.7.md`. Phases A–D not started | — | — | 504894c | — |
| 0.7 | A. Server: AI_ORIGINS | ROADMAP_0.7 | Done — automated (25 tests incl. start-up of the real `serve.ts`, three mutation checks) + real-server check: off, on, refused start; `verify-bundle` 8/8 on both | Yes | Yes (OPERATOR_RUNBOOK, ROADMAP_0.7) | 13d9a95 | `parseAiOrigins` in `server/src/ai-origins.ts`; `/health` reports `aiOrigins`; no app screens yet |
| 0.7 | B. Client: settings and provider client | ROADMAP_0.7 | Done — automated against a stub OpenAI-style server (47 tests: models, streaming, JSON fallback, error map, key redaction, no request when not allowed, busy, cancel, three timeouts, caps) and four mutation checks; no real model or browser yet (phase D) | Yes | Yes (ROADMAP_0.7 §3.3) | pending | `ai-settings.ts`, `ai-client.ts`; nothing is wired to a screen yet |

## Device / fleet facts (measured 3 Dec 2026)

- Server host: Mac (macOS 27.2.1), Node 26.7, firewall "Allow all incoming
  connections" (no prompt expected, none observed).
- Endpoint A: same Mac, Chromium 158 spike instance (Chrome flags: background
  throttling disabled for test stability).
- Endpoint B: Pixel 3 (blueline, Android 15, LineageOS-flavored GSI), browser =
  Jelly WebView (Chromium 140), WiFi 172.16.16.x same subnet as Mac, user
  CA installed via Settings → Encryption & credentials (BiometricPrompt-gated).
- WiFi: client isolation ABSENT (cross-device host↔host/prflx DataChannels open
  directly; router never relays).

## Next recommended phase

Phases 0–5 complete; Phase 6 passed the 30-minute soak and is a pilot
candidate pending explicit release authorization. See `docs/RELEASE_READINESS.md` and
`docs/OPERATOR_RUNBOOK.md`. No further feature phase is planned.

Before authorization, re-run direct and group file transfer on Mac + Pixel
on the current build (`4a68574` or later). The device evidence predates the
post-candidate changes.

## Stop conditions inherited from the plan

Host-only ICE failure, unachievable cert trust, or required-browser failure
end execution and return to planning. No TURN, no server payload relay, no
workaround without explicit approval.
