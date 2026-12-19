# From pilot candidate to production: plan

Status of the starting point: 0.10.0 is on `main` (commit f53e53a), CI is green, and the packaged bundle
passes `verify:bundle`. `docs/RELEASE_READINESS.md` still calls it a **pilot candidate**. This plan lists what
stands between that and "an operator can run it for a team and rely on it".

## What "production" means here

LAN Chat is for a trusted network (an office, a school lab, a site team) run by one operator on a machine
that stays on. Production does not mean the internet, accounts or cloud. It means:

1. **It keeps working.** The server restarts by itself, the certificate never silently expires, and a
   failure shows up in a place the operator looks.
2. **People's data survives.** Browser storage is requested as persistent, and upgrades and rollbacks have
   been rehearsed on real stored data.
3. **It has been seen working** on the browsers and devices people really use, over a real Wi-Fi network,
   and the claimed sizes are sizes that were measured.
4. **A regression is caught before a release.** The browser checks live in the repo and run in CI, not in a
   scratch folder.
5. **A release is a repeatable act** (tag, checksums, notes), done only with the owner's go-ahead.

## What I can do alone, and what I cannot

I can do every item marked **Me**. The machine has Chrome, Edge, an iOS Simulator (Safari engine), an
Android emulator, Xcode and Node, which covers most of the device gap without a person.

What needs you, and nothing else (kept deliberately short, collected in "What I need from you"):

- Installing the certificate on, and carrying out one short session with, real phones or a second computer
  on real Wi-Fi (simulators cannot drop a real access point or show real radio behaviour).
- Naming the machine that will run the server, and accepting the operator choices already listed in
  `docs/RELEASE_READINESS.md` (link previews, nearby rooms, AI origins).
- Saying "tag it" / "publish it". I will not tag, publish a release or push without that.

## Rules I will work by

- One commit per item, tests with each change, docs with each change. Nothing is pushed until the end of a
  phase and only to `main` after CI-equivalent checks pass locally; each push is announced.
- I stop and ask if an item needs a new dependency, changes the wire protocol (version 3) or the storage
  schema (version 6), or would weaken the content security policy.
- Reports state what was **not** tested, as the earlier releases did.
- I stop only processes I started, by pid, and save your uncommitted work with a raw `git diff` that I check
  applies before I touch the files.

## Priorities

Ranked by "what hurts most if it is wrong" divided by effort.

### P0: must be true before anyone relies on it

| # | Item | Why it matters | Who |
|---|---|---|---|
| 1 | Browser regression suite in the repo and in CI | Today the checks that found real bugs (restart, offline, groups, files, admin) live in a scratch folder. One refactor could silently break groups. | Me |
| 2 | Certificate lifetime and trust | The generated certificate lasts 30 days. On day 31 every device shows a warning and nobody can join. | Me (code, docs); you only install the certificate once per device |
| 3 | The server restarts by itself and tells the operator when something is wrong | One crash during working hours ends the chat for everyone who has not already linked. | Me |
| 4 | Persistent storage and a tested upgrade/rollback on real stored data | A browser may evict storage ("best effort" on both test devices). Group data and the leave marker are new in 0.10. | Me |
| 5 | Security pass on 0.10's new surface | Mesh groups, group info, pieces and group files all accept frames from other members. | Me |

### P1: what the claims rest on

| # | Item | Why it matters | Who |
|---|---|---|---|
| 6 | Find the real size limit, then state only what was measured | 100 people could not be measured on one Mac (it collapsed after 10 s). A 100-person mesh means 99 live links per phone. | Me |
| 7 | Soak and memory test of 0.10 (groups, restarts, long messages) | Last soak was 0.6 (30 minutes, five peers). 0.10 added a mesh and message pieces. | Me |
| 8 | Safari-class and Android coverage in simulators, plus Edge | Only Chrome has been used. | Me |
| 9 | Accessibility and phone layout audit of the 0.9 and 0.10 screens | Group info, the new picker with search, the group file card. | Me |
| 10 | Pilot kit: a diagnostics export and a one-page script for a real-device session | It lets a real-device session produce evidence without me watching. | Me builds it; you run it |

### P2: makes it easier to run for months

| # | Item | Who |
|---|---|---|
| 11 | Backup and restore of the server data folder, with a rehearsal | Me |
| 12 | Release process: checksums, release notes, tag and GitHub release (gated) | Me prepare; you approve |
| 13 | Operator documentation: one-page install on macOS and on Linux, troubleshooting by symptom | Me |
| 14 | Dependency and licence watch (`pnpm audit`, pinned versions, a monthly CI job) | Me |

### P3: after real use

Adding people to a group after it exists, resending missed files, and a TURN/STUN option for networks with
client isolation. Not needed for production on a normal LAN; revisit after the pilot.

## Phases

Each phase is independently shippable and independently revertible.

### Phase A: guard what exists (items 1, 4 partly, 14)

**A1. Move the browser checks into the repo.** `e2e/` with a small runner built on the `ws` module the server
already depends on, and the system Chrome (the way `scripts/load-peers.mjs` works). No new dependency.
Port the scripts: direct chat, offline queue, restart, rooms, admin, stickers, panels, limits, groups, group
info, group files, leave, long messages. Each run takes its own port, data folder and Chrome profile, so two
runs can never collide (they collided twice this week). `pnpm e2e` locally; a second CI job runs it on
Ubuntu with Chrome.
*Done when:* `pnpm e2e` passes locally and in CI, and a deliberately broken group send makes it fail.

**A2. Dependency audit job.** `pnpm audit` in a scheduled CI job; fix or document findings.
*Done when:* the job is green or each finding has a written decision.

### Phase B: the server survives (items 2, 3, 11)

**B1. Certificates.** Add a certificate path that lasts long enough for a team (a local CA and a server
certificate, valid for a year, regenerated before expiry) and keep the current script as the quick path.
`/health` and the startup log show days left; the admin screen warns 14 days before expiry. The app's
"Invite with QR code" already serves `/lanchat.crt` for device trust.
*Done when:* tests cover the expiry maths; a certificate 10 days from expiry shows the warning.

**B2. Run as a service.** `docs/ops/` with a launchd plist (macOS) and a systemd unit (Linux): restart on
failure, log rotation, a dedicated data folder, a non-privileged user. A `pnpm service:check` that confirms
the unit file points at a real bundle. Rehearsal: kill the process and confirm it returns and people relink.
*Done when:* I killed the real service three times and the browser pair carried on and relinked.

**B3. Backup and restore.** A documented copy of the data folder plus a script to verify a copy
(`pnpm backup:verify`), and a rehearsal that restores it on a fresh data folder and finds the rooms and admin
passcode intact.
*Done when:* the rehearsal is recorded in the runbook.

### Phase C: data and security (items 4, 5)

**C1. Ask the browser to keep storage** (`navigator.storage.persist()`), show a plain notice when the answer
is no with an Export button next to it, and re-ask after a person has used the app a few times. Tests for the
decision logic. Check in Chrome, Edge and the simulators.
**C2. Upgrade rehearsal on real data.** Build a stored profile with 0.9 (direct chats, a group, files),
upgrade to 0.10, create groups, leave one, then roll back to 0.9 as the runbook says; record what 0.9 shows.
Fix anything unreadable or lost.
**C3. Security pass.** Review every frame handler added in 0.10 (`group-have`, `group-info`, pieces, group
file frames, invites) for forged authors, oversize or repeated frames, memory growth and replays; add tests
for each attack I find. Review the server for the same list as 0.8 (rate limits, admin attempts, headers),
plus the new 100-person room cap. Run the security review skill on the whole diff since 0.9.
*Done when:* every finding is fixed or recorded as accepted risk with a reason; new tests included.

### Phase D: measured claims (items 6, 7)

**D1. Find the knee.** Run 60, 70, 80, 90 people over more Chrome processes with CPU and memory per page,
to tell machine limits from app limits. Check how many peer connections a phone-sized Chrome (emulated memory)
can hold. Decide what the documents say: "tested to N" plus "the app allows 100". The app keeps refusing a
101st person silently, as you asked.
**D2. Soak.** 30+ minutes with ten people, two groups, long messages and three server restarts; heap and
connection counts sampled each minute; no unbounded growth. Repeat once on the packaged bundle.
*Done when:* both results are in `results/` and summarised in the readiness document, good or bad.

### Phase E: devices and accessibility (items 8, 9)

**E1. iOS Simulator (Safari engine).** Trust the certificate in the simulator, run the app, send messages,
pictures and a file, join a room and a group with a Chrome peer, rotate, background and return. The camera
and real network are not simulated; I will say so.
**E2. Android emulator (Chrome).** The same, plus the "reconnect after a network drop" case using the
emulator's network toggle, which does cut the connection.
**E3. Edge.** The browser checks from phase A against Edge.
**E4. Audit.** Accessibility (names, focus, contrast, keyboard) and phone layouts of the new screens, in light
and dark. Fix what it finds.
*Done when:* each target has a pass/fail table in the readiness document and failures are fixed or logged.

### Phase F: pilot kit and release (items 10, 12, 13)

**F1. Diagnostics export.** A button in Settings that saves a small file: app and server version, browser
and OS, link states and their types, reconnect counts, recent error codes. No message content, no names.
Documented as what to send me or the operator after a session.
**F2. One-page pilot script** for you: who needs which device, the exact steps for 30 minutes (join, group,
file, drop the Wi-Fi, return), and what to send back.
**F3. Operator docs and the readiness rewrite.** Install on macOS and Linux in one page; a troubleshooting
table by symptom; `RELEASE_READINESS.md` rewritten with evidence from this plan.
**F4. Release (gated).** Checksums and notes prepared. I tag `v0.10.x` and create the GitHub release **only
after you say so**.

## Order and dependencies

A first (it protects everything after it) → B and C in either order → D → E → F.
B1 (certificates) should be done before E, so the devices are trusted with the long-lived certificate.
Phases are sized to one working session each; A and B are the largest.

## Done when

- `pnpm e2e` passes in CI on every push.
- The server comes back by itself, warns before the certificate expires, and a backup restores.
- Storage is requested as persistent; the 0.9 to 0.10 upgrade and rollback were run on real data.
- Every 0.10 frame handler has been attacked in tests; no open finding without a decision.
- The documents state only tested sizes, with the soak and the knee measurement recorded.
- Chrome, Edge, Safari (simulator) and Android (emulator) pass the same suite or have logged defects.
- One real-device session has been run by you from the pilot script, and its diagnostics are reviewed.
- Then, and only then: the readiness document says "ready for production on a trusted LAN", and the tag is
  made with your approval.

## What I need from you

1. **Now, one answer:** which machine will run the server, macOS or Linux (decides which service file is the
   primary one). If you do not answer I do both and document macOS first.
2. **During phase E/F, one session:** install the long-lived certificate on one or two real phones and a
   second computer, and run the 30-minute pilot script, then send the diagnostics file.
3. **At the end:** "tag it" or "not yet".

Everything else I do without you, and each phase ends with a short report of what passed, what failed and
what was not tested.

## Status

| Phase | Work item | Status | Evidence |
|---|---|---|---|
| A1 | Browser checks in the repo and in CI | Done | `e2e/` (12 checks, about 5 minutes, own port, data folder and Chrome per run); `pnpm e2e` (passes locally, 12 of 12). CI job `e2e` runs it on Ubuntu with Chrome: first run 10 of 12 (two checks sent or checked before a slow runner was ready), fixed to wait for the real condition; green on 8c8b85f. Proof it bites: with group catch-up switched off the group check failed on the catch-up step and passed again on the real code. That proof also showed the first version of the group check was too weak, and it was strengthened. |
| A2 | Dependency audit | Done | `pnpm audit` found 2 critical and 3 moderate, all through `vitest` 3 (a test tool; nothing shipped). Upgraded to `vitest` 4.1.12: 692 tests pass, `pnpm audit` and `pnpm audit --prod` report nothing. Monthly job in `.github/workflows/audit.yml` (not yet run; it runs on its schedule or by hand). |
| B1 | Certificate lifetime and trust | Done | `scripts/gen-certs.sh`: a local authority (10 years, installed once per device) and a server certificate (1 year); `--if-needed` renews only the server certificate (ends within 30 days, an address missing, or not signed by the authority); macOS and Linux. The server hands devices the authority, switches to a renewed certificate without a restart (file change or SIGHUP, an open connection stays open), and warns in its log, `/health` (`certificate.daysLeft`) and the admin screen. 6 server tests, 4 app tests. Rehearsed on a real running server: a certificate 4 days from its end warned, was renewed, and was served within a second. A bug found on the way: under a service's short PATH the script could not find `ifconfig` and named only localhost; `/health` reported it, and it is fixed. Devices must install `ca.pem` once more when you first run the new script. |
| B2 | Run as a service | Done | `scripts/service.sh install|status|logs|uninstall` (launchd on macOS, `systemd --user` on Linux, no sudo), `scripts/run-server.sh` (renews the certificate if due, then starts), `scripts/service-rehearsal.sh`. macOS: install, `kill -9` (back in about 5 s, new process), three kills in a row, an ending certificate renewed by the restart, uninstall: 6 of 6. Linux: the same rehearsal in CI on Ubuntu with real systemd (`service` job, green). Browsers: `e2e/tests/server-crash.e2e.mjs` kills the server hard three times with three people chatting; nobody rejoins by hand and nobody is shown offline. Not tried: a reboot or power cycle; LaunchDaemon mode. |
| B3 | Backup and restore | Done | `scripts/backup.mjs create|verify|restore|selftest`, `pnpm backup:verify` (12 checks, also in CI; it fails when checksum verification is deliberately broken). Rehearsal on the real bundled server: set an admin passcode, made a room, a name and a file limit, backed up, deleted the data and certificates, restored, started: the same authority, the room, the name, the limit and the same admin passcode. Damaged, foreign and traversal archives, a restore while the server runs, and a restore over different files are refused. `docs/SERVER_OPERATIONS.md` has the steps and the list of what was not tested. |
| B+ | A real bug found by the Linux CI run | Fixed | The browser checks failed on Ubuntu in 5 of 6 runs while passing on the Mac: a group invitation never reached one member. A recorder in the test pages (every data-channel frame, sent and received, with times) showed why: a channel's first message can reach the other side just before that side's channel is open, and is discarded. When it was the hello that says who we are, that side dropped everything we sent afterwards. It can happen to anyone on a real network, and is likelier on a slow device. Fix: each side answers the first hello it gets on a link (that proves their channel is open), and a repeat of an unchanged hello is ignored. No change to the wire format. 5 unit tests (they fail without the fix); then three CI runs in a row green (one push, two manual). |
| C1 | Ask the browser to keep the chats | Done | `app/src/lib/storage-persistence.ts` (10 tests): each open is counted; the browser is asked again on the first few opens and then every fifth; after three opens, if it still says no, a notice offers Export all chats, and Not now keeps it away for two weeks. Settings says plainly whether the browser has agreed. `e2e/tests/storage-notice.e2e.mjs` covers a browser that says no (notice, export button, dismissal remembered) and one that says yes (nothing shown). Not tried: Edge, Safari and the simulators (Phase E). |
| C2 | Upgrade and rollback on stored data | Done | `e2e/rehearsal-upgrade.mjs` (`E2E_OLD_ROOT=<built 0.9.0 checkout>`): three browsers, a direct chat with a file, a group; the server and app are swapped for 0.10 and back to 0.9.0 over the same browser storage. Upgrade: every chat, the file record and the group are readable; new groups, a group description, and an old group whose creator is away all work, and the creator gets what she missed. Rollback: nothing is lost (the database stays at version 6); a group made by 0.10 shows in 0.9.0 as hosted by its maker, and with the maker away it says "Host unavailable" and keeps the draft. No fix was needed. Not tried: 0.8 and older, or a profile with years of history. |
| C3 | Security pass | Done | `docs/SECURITY_REVIEW_0.10.md`: every group frame handler, the pieces, group files and the server read; 7 findings fixed with tests (counter pushed out of range, far-future group change, invite flood, pieces counted per claimed author, file offer replay and pile-up, an unconstrained authority, a link in a backup), 2 headers added, 3 risks accepted with reasons. |
| D1 | Find the knee | Done | 90 fully linked and one device with 99 links; 100 everyone-to-everyone did not finish, the Mac gave out first. The phone-sized check moved to E and was done there on a Pixel 3 (99 links). `docs/MEASUREMENTS.md`. |
| D2 | Soak | Done | 32 minutes from source and on the package, no message lost, no leftover links. Four faults found and fixed along the way. `docs/MEASUREMENTS.md`, `results/soak-*.json`. |
| E1 | iOS Simulator (Safari) | Done | iPhone 17e, iOS 26.5, with a Chrome peer. Seven faults found and fixed (small fields zoomed the page, Send closed the keyboard, the header and dialogs left the screen or hid behind it, the emoji picker ran under it, a sideways phone got the desktop layout, messages after Back counted as read). `e2e/tests/phone-layout.e2e.mjs` fails on the previous code and passes now. Not tried: camera, network drop, real device. |
| E2 | Android: a real Pixel 3 (Chrome) instead of the emulator, as you asked | Done | Android 15, Chrome 159. Found and fixed: a picked file failed (two causes: two server connections at once, and the direct link closed while the picker was open), and the message box did not fit sideways with the keyboard up. Wi-Fi off and on, server restart and rooms up to 100 pass. Not tried: camera, TalkBack. |
| E3 | Edge | Done | Edge 159: 17 of 17 browser checks. |
| E4 | Accessibility and phone layout | Done | Names, size, contrast, focus and layout at phone size, light and dark: two small faults fixed. Not tried: a screen reader. Table in `RELEASE_READINESS.md`. |
| F1 | Diagnostics export | Done | **Settings > Save diagnostics** (and on the join screen when joining fails): versions, browser, link states and types, counts, last 200 events and error codes. An event is a fixed code and anything else is refused. 8 unit tests and `e2e/tests/diagnostics.e2e.mjs`, which reads a real file for names, message words, room code and addresses. |
| F2 | Pilot script | Done | `docs/PILOT_SCRIPT.md`: ten timed steps with what passes and what to send back. Replaces the old checklist. Not yet run on real devices. |
| F3 | Operator docs and readiness | Done | `docs/INSTALL.md`, `docs/TROUBLESHOOTING.md`, `docs/RELEASE_READINESS.md` rewritten (older releases in `RELEASE_READINESS_HISTORY.md`). First run and backup tried from a freshly unpacked bundle on macOS; the Linux firewall commands were not tried. |
| F4 | Release (gated) | Done, without the pilot | `v0.10.1` released on 17 December on your say-so to skip the pilot. The real-device session under "Done when" was not run, so the readiness page does not say ready for production. |
