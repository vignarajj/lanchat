# Phase 0 device runbook — LAN feasibility spike

Everything automated is done. What remains is the part only real devices can
prove (plan §0.2–0.4). Budget ~45–60 minutes with a second person if handy.

## Prerequisites (record in evidence JSON, not on paper)

- 3–5 pilot devices available (minimum: 2 for the first gate). Phones count.
- All devices on the pilot WiFi (same SSID/band). Note the band if dual.
- LAN host machine capable of running `pnpm` (any machine with Node 26).
- Router access to toggle WAN (for the 0.3 gate) — if temporarily disabling
  internet on the pilot network is unacceptable, say so; we stop there.

## Setup (operator on LAN host)

```sh
pnpm install
pnpm gen:certs        # writes certs/ca.pem (install on devices) + certs/cert.pem + key.pem (SAN = LAN IPs)
pnpm dev              # prints https://localhost:8443 + the LAN URL(s)
```

## Trust the cert on every device (per device, ~1 min)

The browser must not nag; plan gates on trusted HTTPS, not click-through.

- **macOS**: double-click `certs/ca.pem` → Keychain (System) → Certificate
  "LAN Chat local authority" → Trust → "Always Trust". Chrome follows system keychain.
- **iOS/iPadOS**: AirDrop `ca.pem` → tap → Install Profile →
  Settings → General → About → Certificate Trust Settings → enable for root.
- **Android**: Settings → Security → Install certificate (CA) → `ca.pem`.
  Note: user-installed CAs are honored by Chrome, not by every app — fine here.
- **Windows**: double-click `ca.pem` → Install Certificate → Local Machine →
  Trusted Root Certification Authorities.
- **Linux/ChromeOS**: chrome://settings/certificates → Authorities → Import.

Verify per device: open the LAN URL (e.g. `https://192.168.1.20:8443`) →
no warning → spike page loads fully. **If cert trust fails on a target device,
Phase 0 FAILED per plan gate — stop, record, return to planning.**

## Gate 1 — two-device text + file (plan §0.2)

1. Device A: open URL → room code (6 chars, e.g. `GOLF22` — any A–Z/2–9) →
   Create/Join → "Offer to all peers".
2. Device B: same URL + code → Create/Join (+ nick). Channel must open both
   sides; "Candidate pair" column should read `host ↔ host` (or mdns-host).
3. Repeat connect **10×** (Leave → rejoin both sides): target ≤10 s to an open
   channel each time; note `firstMs` from table.
4. Run "Text → all" with N=100. Both sides `acked == total`, dupes = 0.
5. Run "File → all" (25 MiB default). Both directions if feasible:
   switch which device offered for one pass. SHA column must read `match`.
6. Export results JSON on each device (keeps timestamp + UA + ICE data).

**Pass:** 10/10 connects ≤10 s, text fully acked, 25 MiB SHA match both ways.
**Fail:** any `srflx`/`relay` in pair types, SHA mismatch, or stuck <10 s
connects → record; host-only ICE or integrity failed → STOP per plan gate.

## Gate 2 — WAN off + five peers (plan §0.3)

1. Disconnect WAN: pull the router's WAN/uplink, or power-cycle with WAN
   unplugged. **The LAN itself must stay up.** Confirm devices lost internet
   but still ping each other (no AP isolation — see Gate 3 if they can't).
2. 5 devices total in one room (host + 4 joiners). Room-full must reject a 6th.
3. Host tab runs Text (N=100 ×4 peers) then Relay (N=100 → each joiner, each
   acks individually — per-recipient delivery is the Approach A contract).
4. Host runs File 25 MiB → all 4 (watch `Buffer` note peak; bounded at 8 MiB).
5. Kill host tab (or background-terminate it): joiners' DataChannels should
   drop or stall — record exactly what happens (this is the accepted
   host-loss contract).
6. Stop `pnpm dev` (server kill) while a channel is open: live DataChannels
   must keep working; signaling (new joins/roster) dies with it. Record.
7. Export JSON on every device.

**Pass:** 5/5 connect with WAN off, host-only pairs, per-recipient acks,
buffer stays <8 MiB, failure behavior matches the contract above.

## Gate 3 — environment outcomes (plan §0.4)

Record yes/no + notes for each:

- **AP/client isolation**: if Gate 1 connects, isolation is off — say so.
  If devices cannot connect at all: check router "Wireless Isolation /
  AP Isolation / Client Isolation" and disable.
- **Foreground/background**: each device: send 5 texts while screen on;
  then lock screen 5 min, unlock, send 5 more. Note when delivery lags or
  stalls (browser background freeze is expected — record, don't fight it).
- **Firewall prompts**: note any macOS/Windows firewall prompt on the host
  and your decision (Allow).
- **Browser/OS versions**: evidence JSON captures UA per device; list device
  models + OS versions in the report. Chrome first per plan; record what
  else was tried.

## Wrap-up

- Move every `phase0-evidence-*.json` into `results/` (gitignored, shared
  separately) and hand them to me — I'll compile the Phase 0 report and
  updated estimates (plan §12 handback).
- `certs/` never gets committed. The server certificate lasts a year and renews with `pnpm gen:certs --if-needed`; devices keep trusting `ca.pem` (see docs/SERVER_OPERATIONS.md).

## Stop criteria (from the plan — no silent workarounds)

- Host-only ICE fails on target devices → STOP (no TURN retrofit).
- Certificate trust unachievable on a required device → STOP.
- Required browser fails → record; do not proceed to Phase 1.
- Localhost-only tests never count as feasibility evidence.
