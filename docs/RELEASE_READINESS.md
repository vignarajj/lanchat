# Release readiness — LAN Chat 0.4.0

Date: 2026-12-04, updated 2026-12-08 · Verdict: **PILOT CANDIDATE —
release authorization required.** This is not a production-readiness claim.

## Changes since this assessment

The device evidence below was gathered on `e8dc8a3` (2026-12-04). Fourteen
commits have landed since then, up to `4a68574`. `docs/RELEASE_NOTES.md`
lists them. They include a UI redesign, server hardening, transfer pacing,
group-file relay flow control and a fix for direct file offers.

- Automated checks on `4a68574`: 156 tests, typecheck and svelte-check 0/0
  pass locally. CI run 47826484385 passed tests, typecheck, svelte-check,
  build, network and license audits and packaging.
- The group-file late-accept fix was checked in three headless Chromium
  profiles on the Mac. 8 MiB and 25 MiB files reached both members with
  matching SHA-256 when they accepted 0.5–5 s apart.
- Not repeated on the current build: the Mac + Pixel device acceptance runs
  for phases 1–5, the five-peer run, the 30-minute soak and the responsive
  and accessibility audit. Direct and group file transfer changed the most,
  so the phase 3 and phase 4 runs matter most.

## Evidence summary

| Gate | Result | Evidence |
|---|---|---|
| Phase 0 LAN feasibility | PASS (WAN-off cell documented exception) | `docs/PHASE_0_REPORT.md` |
| Phase 1 rooms/transport | PASS on Mac + Pixel 3 | `docs/PHASE_1_REPORT.md`, `results/phase1-acceptance.json` |
| Phase 2 direct chat/history | PASS on Mac + Pixel 3 | `docs/PHASE_2_REPORT.md`, `results/phase2-device-acceptance.json` |
| Phase 3 direct files | PASS on Mac + Pixel 3; p95 112/63 ms | `docs/PHASE_3_REPORT.md`, `results/phase3-device-perf.json` |
| Phase 4 groups | PASS with 5 peers; p95 192 ms | `docs/PHASE_4_REPORT.md`, `results/phase4-device-acceptance.json` |
| Phase 5 statuses | PASS on Mac + Pixel + late joiner | `docs/PHASE_5_REPORT.md`, `results/phase5-device-acceptance.json` |
| Automated suite | 114 tests at `e8dc8a3`; 156 at `4a68574`. Typecheck, svelte-check 0/0, build | CI-equivalent local commands; CI on every push to main |
| Static bundle | health 200, SPA fallback, asset MIME, traversal 404 | `server/test/static.test.ts`, packaged smoke |
| Responsive/a11y | PASS at 360/390/768/1280; keyboard, focus return, contrast 15.89:1 | `results/phase6-responsive-a11y.json` |
| Dependency licenses | 100 entries; no GPL/AGPL/LGPL | `docs/DEPENDENCIES.md`, `docs/dependencies.json` |
| Network references | PASS — no external runtime URLs in the app bundle. Since 0.5 the server can fetch link previews (off with `LINK_PREVIEWS=off`; see `OPERATOR_RUNBOOK.md` §6) | `results/phase6-network-audit.json` |

## Phase 6 checks performed

- Production bundle builds with `pnpm package`; `node server.mjs` serves the
  built app and signaling on one origin.
- Packaged server `/health` returns version/protocol/uptime; SPA fallback and
  asset MIME verified; `../` traversal rejected.
- Accessibility: modal focus trap and focus return, Escape close, labels,
  visible focus, reduced-motion CSS, safe-area padding.
- Responsive audit at 360/390/768/1280 px: no horizontal overflow in join,
  chat list, chat detail, settings, group creation and status viewer.
- Keyboard-only: join, send message, open/close modals, status viewer
  arrows/space/Escape.
- Network audit: built app references only local assets; no external fonts,
  CDNs, telemetry or image URLs (`results/phase6-network-audit.json`).
- Schema migration v1→v4 covered by tests; blocked-upgrade UX covered.
- Clean bundle extracted to a fresh directory, started on an isolated port,
  health and app verified.

## Known limitations / residual risk

- Only two physical devices (Mac, Pixel 3) plus headless profiles were
  available. Five-peer tests used three additional headless Chrome profiles,
  not five physical devices.
- WAN-disconnected first-load and a physical 3–5 device matrix remain
  unverified in this session. Phase 0 recorded the WAN-off exception; no
  external runtime requests are made by the bundle.
- Edge, Firefox and Safari are unverified.
- Storage is best-effort (`persisted: false` on both physical devices);
  eviction cannot be ruled out. Export is the mitigation.
- Host loss ends a group by design; no host migration.
- 24-hour status expiry is a local retention rule, not remote revocation.
- Five-peer soak: PASS (30m 33s) in `results/phase6-soak.json`; direct
  delivery verified by a per-conversation scan after the run.

## Rollback

See `docs/OPERATOR_RUNBOOK.md` §5. Restore matching app+server bundles; never
downgrade across an unreadable schema. Active rooms are lost on restart.

## Release decision

- [ ] Operator accepts the support matrix and known limits.
- [ ] Pilot authorization recorded by the owner.
- [ ] Clean-install and rollback rehearsal on the target machine/profile.
- [ ] WAN-disconnected first-load verified on the pilot LAN (or explicitly
      accepted as a documented exception).
- [ ] Direct and group file transfer re-checked on Mac + Pixel on the
      current build, or the owner accepts headless-only evidence for the
      changes since `e8dc8a3`.

Until every box is checked, distribute only for internal evaluation.