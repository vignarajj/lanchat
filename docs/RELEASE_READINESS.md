# Release readiness — LAN Chat 0.7.0

Date: 2026-12-10 · Verdict: **PILOT CANDIDATE — release authorization
required.** This is not a production-readiness claim.

## 0.7.0 assessment

0.7.0 adds the first slice of bring-your-own-model AI assist
(`docs/ROADMAP_0.7.md`): "Improve my draft", off unless the operator sets
`AI_ORIGINS`. Four phases on `feature/0.7`, plus the release-prep commit.
`docs/RELEASE_NOTES.md` lists them. No storage-schema, protocol or dependency
change (the lockfile is untouched; `package.json` files change only their
version).

- **What leaves the device:** only when the operator allows an origin, the
  person configures a model and presses the button, the browser sends that
  draft straight to the model. The server never sees the draft, the key or the
  answer. With a cloud model the draft leaves the LAN; the app asks once per
  host first.
- **Automated checks:** 495 tests, server typecheck and svelte-check pass
  locally (0 errors, 0 warnings). **CI has not run on this branch yet:** it
  runs on a pull request or a push to `main`.
- **Audits:** the network audit passes (no outside URLs in the app bundle).
  The server makes no new outside requests. The license report is unchanged
  (136 entries).
- **Package:** `pnpm package` builds `release/lanchat-0.7.0.tar.gz`. The
  bundle (built from `2aa67de`) was extracted to a fresh directory, given its
  own new certificate and started. `verify:bundle` passed 8/8 with AI off and
  8/8 with an allowed origin. `/health` reported 0.7.0; with AI off
  `aiOrigins` was empty and `connect-src` was `'self' wss:` as before.
- **Browser checks on the packaged bundle** (headless Google Chrome 158 on the
  Mac, several browser profiles on the real server):

  | Suite | Server setting | Checks passed |
  |---|---|---|
  | QR join (0.5) | AI off | 14 |
  | Room controls (0.5) | AI off | 30 |
  | Listing controls for owners (0.6 C) | AI off | 29 |
  | Nearby rooms and approvals (0.6 D) | AI off | 35 |
  | Nearby rooms end to end (0.6 E) | AI off | 23 |
  | AI assist: settings, drafts, cancel, errors, consent (stub model) | AI on and off | 57 |
  | Improve my draft in a group chat, as host and member (stub model) | AI on | 22 |
  | Real local Ollama: model list, badges, a real rewrite | AI on | 11 |
  | Offline delivery (0.5) | AI off | 13 |
  | Emoji and stickers (0.5) | AI off | 21 |
  | Previews and viewers (0.5) | AI off | 37, 1 failed (below) |
  | Link cards, and with `LINK_PREVIEWS=off` (0.5) | AI off | 27 and 5 |
  | Disappearing messages (0.5) | AI off | 27 |
  | History move (0.5) | AI off | 33 |

  0.6 E first stopped after 1 check when run right after 0.6 D on the same
  server, most likely because both share the per-address limit on join
  requests. Alone on freshly started servers it passed 23/23.
- **Fixed after the 0.7.0 merge, not in v0.6.0 or the 0.7.0 checks above:**
  opening a Markdown file with an `<img onerror=…>` logged a content security
  policy error in Chrome 158. Nothing ran and the handler was not in the
  rendered page. Cause: Chrome checks an `on*` attribute against the policy as
  soon as its parser creates one, even in an inert `DOMParser` document, and
  DOMPurify has to parse a file to clean it. The app now cleans Markdown in the
  window of a removed iframe, where nothing is checked or run; the policy is
  unchanged. Checked on a built app in headless Chrome 158 (console empty for
  sender and receiver; the old build logs the error) and with the renderer
  alone in a macOS WebKit view. Not run on a phone, Firefox or Edge.
- **Not done on 0.7.0:** no cloud provider has been called with a real key, so
  treat cloud models as untested. Nothing in 0.7 has run on the Pixel, Safari,
  Firefox or Edge. The 0.5 and 0.6 device checks are also still open (below).

## 0.6.0 assessment

0.6.0 adds nearby rooms (`docs/ROADMAP_0.6.md`): owners can list a room,
the landing screen shows the list, and anyone in a room can let a person in.
Five phases, one commit each, from `8b01d3f` to `5031375`, plus the
release-prep commit. `docs/RELEASE_NOTES.md` lists them. No storage-schema or
dependency change (`package.json` and the lockfile are untouched).

- **Automated checks:** 402 tests, server typecheck and svelte-check pass
  locally (0 errors, 0 warnings). **CI has not run on this branch yet**: it
  runs on a pull request or a push to `main`.
- **Audits:** the network audit passes (no outside URLs in the app bundle).
  The server makes no new outside requests. The license report is unchanged
  (no dependency change).
- **Package:** `pnpm package` builds `release/lanchat-0.6.0.tar.gz`. The
  bundle was extracted to a fresh directory and started on its own ports.
  `verify:bundle` passed 8/8 and `/health` reported 0.6.0 with
  `roomDiscovery` true, and false when started with `ROOM_DISCOVERY=off`.
- **Browser checks on the packaged bundle** (headless Chromium on the Mac, up
  to eight browser profiles on the real server, one run per suite; 0.5
  suites re-run for regressions):

  | Suite | Checks passed |
  |---|---|
  | QR join (0.5) | 14 |
  | Room controls (0.5) | 30 |
  | Listing controls for owners (phase C) | 29 |
  | Nearby rooms and approvals (phase D) | 35 |
  | End to end: limits, hand-over, passcode, full, removed, name clash, 2-minute expiry (phase E) | 23 |

  Phase E gave the same 23 checks on the source build and on the bundle.
  The first packaged run stopped after 12 when the headless browser itself
  crashed ("Target crashed", a harness failure). The Playwright browser
  cache was gone by then, so that rerun used the installed Google Chrome
  158 instead of Playwright's Chromium, with the same results. Phases 1, 2, C
  and D ran on Playwright's Chromium.
- **Found while verifying:** a person could ask to join under a name a member
  already uses, which would take over that member's seat on approval. Fixed
  in phase E: such a request is refused (`nick-taken`), with tests.
- **Not done on 0.6.0:** nothing in 0.6 has been run on the Mac + Pixel pair,
  Safari or Firefox. The 0.5 features are also still open (below). The
  five-peer run, the 30-minute soak and the responsive/accessibility audit
  were not repeated; the new landing list was checked at 390 px for overflow
  only.

## 0.5.0 assessment

0.5.0 adds the eight features in `docs/ROADMAP_0.5.md`, one commit each,
from `bcd2b9a` to `63b4a56`. `docs/RELEASE_NOTES.md` lists them.

- **Automated checks:** 296 tests, server typecheck and svelte-check pass
  locally (0 errors, 0 warnings).
- **Audits:** the network audit passes: the app bundle references no
  outside URLs. The license report has 136 entries and no
  GPL/AGPL/LGPL.
- **Package:** `pnpm package` builds `release/lanchat-0.5.0.tar.gz`. The
  bundle was extracted to a fresh directory and started on its own port.
  There, `verify:bundle` passed 8/8 and `/health` reported 0.5.0.
- **Browser checks:** each feature was checked in headless Chromium on the
  Mac, with two to four browser profiles talking over the real server.
  Earlier phases were re-run after each later one.

  | Phase | Checks passed |
  |---|---|
  | QR join | 14 |
  | Room controls | 30 |
  | Offline delivery | 13 |
  | Emoji and stickers | 21 |
  | Previews | 38 |
  | Link cards | 27, plus a check with `LINK_PREVIEWS=off` |
  | Disappearing messages | 27, with a fake clock |
  | History move | 33 |
- **Schema:** the v4→v5→v6 upgrades, and a blocked upgrade, are covered by
  tests.
- **Not done on 0.5.0:** none of the 0.5 features has been run on the Mac +
  Pixel pair or any other physical device. The five-peer run, the 30-minute
  soak and the responsive/accessibility audit have not been repeated either.
  The device evidence below is from 0.4.0.

## 0.4.0 baseline

### Changes since the 0.4.0 device runs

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

### Evidence summary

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
| Dependency licenses | 100 entries at 0.4.0, 136 at 0.5.0; no GPL/AGPL/LGPL | `docs/DEPENDENCIES.md`, `docs/dependencies.json` |
| Network references | PASS — no external runtime URLs in the app bundle, re-run on 0.5.0. Since 0.5 the server can fetch link previews (off with `LINK_PREVIEWS=off`; see `OPERATOR_RUNBOOK.md` §6) | `results/phase6-network-audit.json` |

### Phase 6 checks performed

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
- Schema migration v1→v4 covered by tests (v6 since 0.5.0); blocked-upgrade UX covered.
- Clean bundle extracted to a fresh directory, started on an isolated port,
  health and app verified.

### Known limitations / residual risk

- Only two physical devices (Mac, Pixel 3) plus headless profiles were
  available. Five-peer tests used three additional headless Chrome profiles,
  not five physical devices.
- WAN-disconnected first-load and a physical 3–5 device matrix remain
  unverified in this session. Phase 0 recorded the WAN-off exception; no
  external runtime requests are made by the bundle.
- Edge, Firefox and Safari are unverified.
- Storage is best-effort (`persisted: false` on both physical devices);
  eviction cannot be ruled out. Export, or a history move, is the
  mitigation.
- Host loss ends a group by design; no host migration.
- 24-hour status expiry is a local retention rule, not remote revocation.
- Five-peer soak: PASS (30m 33s) in `results/phase6-soak.json`; direct
  delivery verified by a per-conversation scan after the run.

## Measured on 16 December 2026 (after 0.10.0)

Numbers and method in `docs/MEASUREMENTS.md`; all from one Mac with headless Chrome.

- **Size:** 90 copies of the app fully linked; one device linked to 99. A full 100 did not finish (the
  Mac gave out). The app allows 100. **100 real devices have not been tried.**
- **Soak:** 32 minutes, ten people, three server restarts, from source and on the package: no message
  lost, no leftover links.
- **Found and fixed:** slow long chats, a link stuck connecting, an unreadable notice on phones, and a
  received group file marked interrupted.
- **Still open:** only one real phone (Android) tried, no real iPhone and no multi-device network since 0.10.0. The verdict stays pilot candidate.

## Devices and accessibility, 16 December 2026 (Phase E, after 0.10.0)

One Mac, one real Android phone on its Wi-Fi, and simulated or headless peers. No real iPhone and no
second computer were used.

### Android: Chrome 159 on a Pixel 3 (Android 15) with a desktop Chrome peer

| Check | Result |
| --- | --- |
| Opens with the local authority installed through Android's settings, no warning | Pass |
| Join a room by code; linked to the desktop; direct messages both ways with delivery ticks | Pass |
| A group made on the desktop appears; messages, group description and emoji search with the keyboard up | Pass |
| A group file and a direct file received | Pass |
| A picture picked on the phone and sent, direct and to a group | Failed, fixed |
| Back to the chat list: a new message counts as unread | Pass |
| Messages sent while Chrome was in the background (about 30 s and 100 s) arrive on return | Pass |
| Wi-Fi off and on: a message written on each side while off arrives | Pass |
| Reload restores the room; reconnects by itself after a server restart | Pass |
| Sideways: one pane; typing and sending | Failed with the keyboard up, fixed |
| Rooms of 30, 60 and 100 people (the phone linked to all), one group message to all | Pass (`MEASUREMENTS.md`) |
| Camera, light theme on the phone, TalkBack, a locked screen for long, other phones | Not tested |

The failed file had two causes. A retry and a wake-up together opened two server connections, and the
server then told the app that another tab had taken over. And the other side closed the direct link as
soon as the server lost the phone, which happens whenever the file picker is open.

### iPhone: Safari in the iOS Simulator (iPhone 17e, iOS 26.5) with a desktop Chrome peer

| Check | Result |
| --- | --- |
| Opens with the local authority trusted, no warning; `/lanchat.crt` served as a certificate | Pass (authority added with `simctl`, not through the Settings screens) |
| Join a room by code; linked to the desktop; direct messages both ways with delivery ticks | Pass |
| A group made on the desktop appears, and messages arrive | Pass |
| A small file received (Safari asks before saving); a 3.9 MiB photo sent from the library | Pass |
| Typing: no zoom, Send keeps the keyboard, header and dialogs stay on screen | Failed, fixed |
| Emoji search with the keyboard up | Failed, fixed (two rows of results) |
| Sideways: one pane with room to type | Failed, fixed |
| Messages after going Back to the chat list count as unread | Failed, fixed |
| Messages sent while Safari was in the background (about 75 s) arrive on return | Pass |
| Reload restores the chat; reconnects by itself after a server restart | Pass |
| Camera, Wi-Fi drop, iPad, installing the authority by hand | Not tested |

Repeated after the Android fixes: join, a message sent while Safari was in the background, and a 3.9 MiB
photo after 40 s in the picker all pass. While Safari is asleep the sender can see "Not delivered"; it
changes to delivered when Safari wakes.

Cosmetic, not fixed: a button keeps its hover highlight after a tap on iOS.

### Desktop browsers

| Check | Result |
| --- | --- |
| Microsoft Edge 159: all browser checks | Pass, 17 of 17 |
| Google Chrome 159: all browser checks | Pass, 17 of 17 |
| Full pass by hand-written script in ego lite, three people (two in ego lite, one in headless Chrome) | Pass |

### Accessibility and phone layout (375×667 and sideways, light and dark, headless Chrome)

| Check | Result |
| --- | --- |
| Every visible control has a name; images have alternative text | Pass |
| Controls at least 24×24; no sideways scrolling | Pass |
| Text contrast 4.5:1 (3:1 for large text) | Failed on times in the selected chat row (4.3), fixed. Emoji glyphs are in colour and are not judged |
| Keyboard focus is visible on the join, chat and settings screens | Pass |
| Developer tools box on a short screen | Its hint was cut off, fixed |
| Screen reader (VoiceOver, TalkBack) | Not tested |
| Admin panel at phone size, status viewer, file viewer | Not audited |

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
- [ ] The 0.5 features checked on Mac + Pixel, or headless-only evidence
      accepted: QR join from a phone camera, room controls, offline
      delivery, previews, link cards, disappearing messages and a history
      move. The camera and certificate steps matter most.
- [ ] The operator decides whether the server may make link-preview
      requests to the internet (`LINK_PREVIEWS`).
- [ ] The 0.6 features checked on Mac + Pixel, or headless-only evidence
      accepted: the Nearby rooms list, asking to join, and a member letting
      someone in, across two devices on the pilot LAN.
- [ ] The operator decides whether nearby rooms stay on (`ROOM_DISCOVERY`),
      and accepts that a listed room's name and head count are visible to
      anyone who can reach the server.
- [ ] CI is green on the pull request for 0.6.0 before the tag.
- [ ] The operator decides whether AI assist is allowed (`AI_ORIGINS`), and for
      which model origins.
- [ ] If a cloud origin is allowed, the owner accepts that drafts then leave
      the LAN and that no real cloud provider has been tried.
- [ ] Improve my draft checked on the browsers people will use, or
      headless-only evidence accepted.
- [ ] CI is green on the pull request for 0.7.0 before the tag.

Until every box is checked, distribute only for internal evaluation.