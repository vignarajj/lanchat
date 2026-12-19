# Phase 3 report — bounded direct file transfer

Scope source: the original MVP plan (a Word document, no longer in the repository) §9 (3.1–3.3).
Status: **Complete — real-device acceptance PASS** (Mac + Pixel 3,
2026-12-04), including the 20-probe latency gate. Evidence:
`results/phase3-device-acceptance.json`, `results/phase3-device-perf.json`,
`results/phase2-phase3-checks.json`, `docs/payload-events.md`. Tracker:
`docs/history/PLAN_STATUS.md`.

## 1. Delivered

**3.1 consent, bounds, framing, backpressure**
- Offer precedes bytes; accept/decline; offers expire after 60 s. Sender,
  transfer and conversation are bound to the established peer identity and
  room; unsolicited/malformed frames are rejected.
- 25 MiB cap, ≤16 KiB chunks (also capped by the negotiated SCTP message
  size), strict chunk order/count/length, whole-file SHA-256.
- One outgoing + one incoming transfer at a time. Sender reads one chunk at
  a time and pauses above a 1 MiB channel-buffer high-water mark, so sender
  queues do not grow with file size and chat frames interleave.

**3.2 progress, cancel, integrity, persistence, download**
- Independent progress, cancel, interrupted, failed, declined and expired
  states. Cancel from either end drops partial data and leaves retry.
- Receiver persists the validated blob before sending `file-complete`;
  storage failure withholds success and the sender shows failed.
- Completed files are stored in IndexedDB with an explicit Download action;
  object URLs are revoked. Metadata can outlive a removed blob.

**3.3 limits, cleanup, safe rendering**
- 25 MiB enforcement before offer; quota checks on write; partial chunks
  released on completion/failure/cancel/clear.
- Retry is a fresh offer from byte zero with a new transfer id — never
  presented as resumable.
- Filenames are path/control-stripped and length-bounded; MIME is validated
  with an `application/octet-stream` fallback; names render as plain text and
  downloads never auto-open.

No group relay and no concurrent transfers were added.

## 2. Verification

- `pnpm test`: **90/90**. Phase 3 coverage includes:
  - 0-byte, 1-byte, exact chunk-boundary and 25 MiB round-trips with
    matching SHA-256;
  - no bytes before consent; decline; sender/receiver cancel; disconnect;
  - oversized declarations, malformed/out-of-order/unexpected chunks,
    duplicate offers;
  - receiver quota failure withholds completion;
  - retry from zero with a fresh transfer id;
  - backpressure holds the sender queue at one chunk while a chat message
    is delivered, then the transfer completes.
- `pnpm typecheck` clean; `svelte-check` 0/0; `vite build` succeeds.
- Headless Chrome 158, two isolated browser profiles: file offer modal →
  accept → both sides complete, zero console/runtime errors.

## 3. Real-device acceptance and performance

Rooms `P23DEV` / `PERF23`, same fleet as Phase 2. All checks passed.

| Check | Result |
|---|---|
| 0-byte / 1-byte / 2×16 KiB boundary | PASS — exact bytes and SHA-256 |
| 25 MiB Mac → Pixel | PASS — 5.3 s, 39.39 Mbps |
| 25 MiB Pixel → Mac | PASS — 8.4 s, 24.89 Mbps |
| 20 probes during 25 MiB, Mac → Pixel | PASS — all 20 sent while transfer in progress; p95 **112 ms**, max 112 ms |
| 20 probes during 25 MiB, Pixel → Mac | PASS — all 20 sent while transfer in progress; p95 **63 ms**, max 66 ms |
| Integrity / persistence | PASS — sender and receiver SHA-256 match; receiver blob size 25 MiB |

Resource checks:

- JS heap sampled every 100 ms during transfer: Mac peaked around 83–84 MB
  (baseline ~5–6 MB), then fell after completion; no growth proportional to
  an unbounded queue. WebView `performance.memory` is quantized (10 MB
  steps), so the phone number is coarse.
- `navigator.storage.estimate()`: usage grew ~26–28 MB per stored 25 MiB
  file and dropped after clear on both devices.
- `navigator.storage.persisted()` is **false** on both devices. Storage is
  therefore best-effort and eviction remains possible; the UI/docs keep the
  export caveat. Eviction was not forced destructively. Quota-failure
  behavior is covered by fault-injection tests, not by filling a device.
- Clear-all removed the test records and reduced usage on both devices.

## 4. Not run / pending

Keyboard-only and responsive visual matrices belong to Phase 6 and were not
claimed here. Phase 4 (groups) can start on this evidence.