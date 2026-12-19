# Phase 0 report — LAN feasibility spike

Date: 3 Dec 2026. Plan: the original MVP plan (a Word document, no longer in the repository).
Verdict: **PASS** — no plan stop condition triggered. One §0.3/§0.4 cell
(WAN-disconnected round) is NOT RUN because the operator could not cut the
router uplink; its risk is structurally mitigated (see §6). Every gate's raw
evidence lives in `results/*.json`.

## 1. What was tested

Disposable spike (`spike/www/`, vanilla ES modules, zero build) served by the
phase-0 signaling server (`server/`, Node + ws, single HTTPS/WSS port on 8443,
self-signed CA with SAN = LAN IP). Plan rules enforced in the spike:

- ICE config host-only: `iceServers: []`, non-host candidates filtered client-
  side; public STUN available only as an explicit contrast mode (not used in
  any passing run).
- Signaling relays SDP/ICE only; chat/file payloads never touch the server.
- Room = exactly 6 chars; 5-peer cap enforced server-side.
- Files: 16 KiB chunks, bounded buffers (high-water 8 MiB / low-water 1 MiB),
  SHA-256 verified end-to-end.
- Text: per-message id, receiver ack, duplicate detection.

## 2. Gate 1 — two-device spike (plan §0.2) — PASS

Fleet: Mac (Chromium 158) + Pixel 3 (Jelly WebView / Chromium 140, Android 15).

| Check | Mac→Pixel (`mac-android-gate1-ab`) | Pixel→Mac (`mac-android-gate1-ba`) | Mac↔Mac smoke (`mac-mac-gate1-ab/ba`) |
|---|---|---|---|
| Connect cycles | 10/10 | 10/10 | 10/10 each |
| firstMs (≤10s target) | 92–134 ms | 56–157 ms | 8–12 ms |
| Candidate pair types | host↔host / host↔prflx | host↔host / host↔prflx | host↔host |
| srflx/relay ever seen | never | never | never |
| Text (N=100) | acked 100, dupes 0 | acked 100, dupes 0 | acked 100, dupes 0 |
| 25 MiB file | SHA match (~1 s) | SHA match (phone CPU) | SHA match |

Cert trust: user CA installed on Android through system settings
(credential-storage flow, biometric-gated); macOS via `security
add-trusted-cert` (login keychain). `curl https://…:8443` succeeds without
`-k`; Jelly shows padlock without interstitial.

## 3. Gate 2 — five peers + failure semantics (plan §0.3) — PASS

Fleet: 4 Mac tabs (creator `opM0`, `opM1–3`) + phone (`op63`), room of 5.

| Check | Evidence | Result |
|---|---|---|
| 5 join, creator offer to all | gate2 setup (`results/gate2-relay.json` context) | 4 DCs open; firstMs 7–27 ms Mac↔Mac, 98–119 ms to phone; host↔host |
| Creator relay ×100 → 4 recipients | `gate2-relay.json` | acked 4×100, dupes 0 |
| 25 MiB → all 4 recipients simultaneously | `gate2-file.json` | 4/4 SHA match |
| 6th peer rejected | `gate2-sixth.json` | `room-full` from server |
| Server killed mid-session | `gate2-serverkill-dc.json` | every page logs "signaling closed — open DataChannels are independent"; 20 text bursts acked to 4 recipients with signaling DEAD |
| Server restart + rejoin | `gate2-serverkill-rejoin.json` | 5 peers rejoin fresh room, 4 DCs open |
| Host (creator) tab closed | `gate2-hostkill.json` | all 4 survivors log fresh `connection failed → opM0` (two ICE-failure waves at close+5 s); DCs gone — group-host-loss contract observable |

Notes: room codes are exactly 6 chars (validated both ends). Host-kill
"noticed" flags in the JSON show false positives from stale baseline log
counts; freshness is proven by the timestamps of the new `connection failed`
lines. Spike logs include offer-expiry timer messages that fire after PCs are
already closed — cosmetic.

## 4. Gate 3 — environment outcomes (plan §0.4)

| Check | Result |
|---|---|
| AP/client isolation on WiFi | ABSENT — cross-device host-candidate DataChannels open directly (§2) |
| macOS firewall | "Allow all incoming connections"; no prompt observed at any point |
| Phone screen-off 5 min mid-session | **SURVIVED** (`results/gate3-sleep.json`) — DataChannel stayed open through 5 min screen-off; phone→Mac 100-text round-trip acked 100/100 after wake; phone's signaling socket died during sleep while the DataChannel stayed live (signaling/peer failure separation demonstrated on real device) |
| Renderer death during later doze | Webview renderer killed → "Webpage not available", all state lost incl. DataChannel. Recovery = fresh navigation + rejoin proven (5/5 peers, firstMs 150 ms). Expected for renderer death; informs reconnect UX in Phase 1. |
| WAN-disconnected round | **NOT RUN** — operator could not cut router uplink (see §6) |

## 5. Supported fleet (proposal)

Qualified: Chrome/Chromium desktop ≥140 (tested 158), Android WebView-based
browsers ≥140 honoring user CAs (tested Jelly 140 on Android 15), on a WiFi
subnet without client isolation, with user CA or trusted-CA HTTPS. Chrome
first per plan; the spike never relied on STUN/TURN/Internet.

Deployment prerequisites: server host on same L2 as all endpoints; self-signed
CA provisioned per device (biometric confirmation on Android); server process
restart strategy = accept room loss (rooms are in-memory by design; history
stays local to devices).

## 6. Pending cells

- [x] Phone screen-off 5-min survival probe — PASS (`results/gate3-sleep.json`)
- [ ] WAN-off 2-device round — **NOT RUN** (operator constraint). Mitigation: every
  test above already ran with public ICE structurally absent (`iceServers: []`,
  non-host candidates filtered) and LAN-only signaling on 172.16.16.x/24 — the
  conditions WAN-off was meant to guarantee were in force by construction. Residual
  risk: low — an mDNS/host-candidate or LAN-DNS dependence on internet reachability
  was never observed. Optional follow-up before pilot: one `sudo pf` rule on the
  server host blocking non-RFC1918 egress for Chrome/node, or cut uplink at a
  convenient moment, and repeat `mac-android-gate1-ab`.
- [x] Teardown spike instance, final commit, re-estimates P1–P6

## 7. Re-estimated phases (final)

Estimates are for **agentic execution** (LLM agent + operator gates), measured
from Phase 0/1 completion of this repo — not a human-engineering-day count:

| Phase | Agent session | Operator (you) gates | Actual |
|---|---|---|---|
| 0 | scaffold + harness + drivers | cert trust, gate 1–3 runs (~45–60 min) | done |
| 1 | versioned protocol, app shell, hardening | 2-device acceptance (~20 min) | done |
| 2 | ~1 focused session (schema `idb`, identity, dedupe/ack + manual re-send, chat UI, export/clear, tests, commit) | 2-device chat drive + export check (~20–30 min) | pending |
| 3 | ~1 focused session (consent + 60 s offer expiry, ≤25 MiB chunk engine from proven spike patterns, integrity, cancel) | 2-device file drive: 25 MiB both ways, refusal, expiry, cancel (~45–60 min) | pending |
| 4 | ~1 focused session (creator-hosted relay, per-recipient delivery) | 5-peer group drive (~45–60 min) | — |
| 5 | ~1 focused session (24 h statuses) | status lifecycle drive (~30 min) | — |
| 6 | pilot packaging + runbook | pilot rehearsal (~60 min) | — |

Roughly one focused agent session per phase plus one operator gate per phase;
phases stay sequential with a review gate between each. The long poles are the
physical device gates, not the code.

Stop conditions: none triggered. Host-only ICE held everywhere; cert trust
achievable on both OS families; both browsers passed.
