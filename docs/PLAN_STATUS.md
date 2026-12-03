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
| 0 | 0.4 environment outcomes + fleet definition | 0.4 | **Pass** | Yes (gate3-sleep.json) | Yes (report §4–5) | (this commit) | Sleep: DC survived 5-min screen-off, phone→Mac 100/100 post-wake; renderer death measured + recovery proven; AP isolation absent; firewall no prompts |
| 0 | 0.4 repo baseline: git, commands, review flow | 0.4 | Done | Yes | Yes (README) | a2a16ef | |
| 0 | Phase 0 report + re-estimate → review | §12 | Done — awaiting user review | — | Final | (this commit) | docs/PHASE_0_REPORT.md: verdict PASS, one NOT-RUN cell documented, re-estimates final |
| 1 | Runtime, rooms, transport | P1 | Not Started | — | — | — | Gated on Phase 0 pass + user review |
| 2 | Durable direct messaging + schema + export | P2 | Not Started | — | — | — | |
| 3 | Direct file transfer + consent + integrity | P3 | Not Started | — | — | — | |
| 4 | Groups + host relay + per-recipient delivery | P4 | Not Started | — | — | — | |
| 5 | Photo statuses (24h) | P5 | Not Started | — | — | — | |
| 6 | Qualify, package, pilot, rollback rehearsal | P6 | Not Started | — | — | — | |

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

Phase 0 complete (PASS, one NOT-RUN cell documented). User review of
`docs/PHASE_0_REPORT.md` → then Phase 1 (runtime, rooms, transport).

## Stop conditions inherited from the plan

Host-only ICE failure, unachievable cert trust, or required-browser failure
end execution and return to planning. No TURN, no server payload relay, no
workaround without explicit approval.
