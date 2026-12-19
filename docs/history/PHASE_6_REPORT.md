# Phase 6 report — qualify, package and pilot candidate

Scope source: the original MVP plan (a Word document, no longer in the repository) §9 (6.1–6.4).
Status: **Pilot candidate — release authorization required.** Evidence:
`results/phase6-responsive-a11y.json`, `results/phase6-soak.json`,
`docs/OPERATOR_RUNBOOK.md`, `docs/RELEASE_READINESS.md`,
`docs/DEPENDENCIES.md`. Tracker: `docs/history/PLAN_STATUS.md`.

## 1. Delivered

**6.1 responsive, keyboard and accessibility**
- Fixed a 360 px overflow: grid/flex panes now carry `min-w-0`, and the join
  form inputs shrink correctly. Verified no horizontal overflow at
  360/390/768/1280 px for chats, people and settings.
- Keyboard focus order on join, visible focus, modal focus trap and focus
  return, Escape close, status viewer arrows/Space/Escape.
- Labels for composer/inputs, safe-area padding, `viewport-fit=cover`,
  reduced-motion CSS, light/dark contrast measured at 15.89:1 for body text.
- Long nicknames (32 chars) and 500-character messages render without
  overflow.

**6.2 qualification**
- Automated suite: **114 tests** across 13 files, `tsc --noEmit`,
  `svelte-check` 0/0, production build.
- Real-device evidence from Phases 1–5 on Mac + Pixel 3; five-peer group and
  status tests with additional headless profiles.
- Responsive/accessibility audit: `results/phase6-responsive-a11y.json`
  (PASS, including screenshots at 360 and 1280 px).
- Five-peer foreground soak with periodic group/direct messages, 1 MiB group
  files and status posts: `results/phase6-soak.json` (see §3). The soak uses
  the Mac plus four headless Chrome profiles; the Pixel is covered by the
  phase-specific device runs.

**6.3 packaging and operations**
- `pnpm package` builds the Svelte app, bundles the signaling server with
  esbuild, and produces `release/lanchat-<version>.tar.gz` plus `BUILD.json`
  (version, git SHA, protocol, build time).
- The bundle is self-contained: `node server.mjs` serves app + WSS on one
  origin. Only `ws` is a runtime dependency and is included.
- `/health` reports version/protocol/rooms/uptime without content, codes or
  tokens.
- `docs/OPERATOR_RUNBOOK.md` covers install, certs, firewall, fixed origin,
  backup, upgrade/rollback, diagnostics and known limits.
- `docs/DEPENDENCIES.md` + `docs/dependencies.json` inventory 100
  package-version entries; no GPL/AGPL/LGPL. Direct runtime dependencies:
  `idb` (ISC), `svelte` (MIT), `ws` (MIT).
- Static tests cover index, assets, SPA fallback, MIME/cache headers and
  traversal rejection. The extracted bundle was started on an isolated port
  and verified.
- Network audit (`results/phase6-network-audit.json`): no external runtime
  references in the built bundle; Svelte error documentation URLs are
  strings, not requests.

**6.4 release decision**
- `docs/RELEASE_READINESS.md` records the evidence, support matrix, residual
  risks and the explicit authorization checklist. No production-readiness or
  broad-browser claim is made.

## 2. Verification commands

```sh
pnpm test
pnpm typecheck
pnpm --filter @lanchat/app check
pnpm --filter @lanchat/app build
pnpm licenses:report
pnpm network:audit
pnpm package
```

## 3. Soak and remaining limits

`results/phase6-soak.json`: **PASS**. Five desktop browser profiles ran for
30m 33s (180 ticks): 180 group messages, 60 direct messages, 20 group file
transfers and 5 status posts. Every peer saw 180 unique group messages with
0 failed; all 60 direct messages were delivered (verified by a per-
conversation scan); all file recipients completed; no uncaught exceptions or
console errors. Peak sampled JS heap was ~21.9 MB (quantized headless value).
The soak script's own summary line had a typo after writing evidence; the
JSON artifact is complete and was independently checked.

Not claimed:

- Five physical devices. Phase acceptance used the Mac, Pixel 3 and three
  headless Chrome profiles; the 30-minute soak used the Mac and four headless
  Chrome profiles because the Pixel WebView became unresponsive under
  repeated CDP automation.
- Edge, Firefox, Safari, or a physical 3–5 device matrix.
- WAN-disconnected first-load on the pilot LAN (Phase 0 documented the
  WAN-off exception). The bundle makes no external runtime requests.
- Eviction under real storage pressure; `persisted` is false on both physical
  devices, so export remains the mitigation.
- Disposable-profile upgrade/rollback rehearsal passed
  (`results/phase6-rollback.json`): a copied profile retained conversation,
  message and status records across a bundle swap and a return to the
  original bundle.

Release remains blocked on explicit owner authorization and the checklist in
`docs/RELEASE_READINESS.md`.