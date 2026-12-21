# Launch week: LAN Chat as an open-source release on Product Hunt

Plan written 19 December 2026 (Saturday). Target: **Saturday 26 December 2026**, which Product Hunt opens at
00:01 Pacific (13:31 in India). Status: **Phases 0 to 2 done; 0.11.0 released (private); Phase 4 drafted; the public switch and the Product Hunt draft wait for the owner.**

## Goal

Publish LAN Chat as a public open-source project (MIT) and launch it on Product Hunt on 26 December, with a
repository, release, README and launch page that a stranger can follow from "what is this" to "I am chatting" in
ten minutes, and with claims that match what was actually tested.

## Feasibility

Feasible, with changes. Confidence 80%.

- The product is in a releasable state: 789 of 789 tests, 20 of 20 browser checks, CI green, a release bundle with
  checksums, an install guide, an operator runbook, a security review, and a MIT `LICENSE`.
- Product Hunt checked on 19 December: this account can launch (no blockers), 26 December is open (two launches
  per day are allowed), scheduling opens from 20 December. A launch needs a name of at most 40 characters, a tagline
  of at most 60, a description of at most 500, up to three topics, and, for "open source", a link to a public
  GitHub (or GitLab, Bitbucket) repository. No product named LAN Chat is listed. Nearest open-source neighbours:
  Bitchat (Bluetooth), Anytype Chats, MeshLive, none on a shared Wi-Fi in a browser.
- **What is thin:** the real-device pilot was never completed (the iPhone ran steps 1 to 8 only), QR joining and a
  real photo pick were never tried, Linux has only CI behind it, and a member of a room can write in another
  member's name (an accepted risk). The launch text must say so. Overclaiming is the main risk to the launch.
- **Timing:** 26 December is the day after Christmas and a Saturday: less competition, less traffic. If the
  numbers matter more than the date, 5 or 6 January is a normal week. This plan keeps 26 December, because the
  owner chose it.

## Decisions that are the owner's (nothing below happens before these)

1. **Make the repository public.** Until then nothing can be launched. Proposed: Wednesday 23 December, after the
   history check and the clean-up.
2. **Keep the git history** (recommended) or start a fresh one. A quick scan of the 361-file history found no private
   key, token or personal identifier worth hiding. Rewriting history needs a force push and is not needed.
3. **Who posts.** The launch is posted from the owner's Product Hunt account. Claude drafts and can schedule it only
   on a clear yes; Claude never posts comments or votes.
4. **Name.** Keep "LAN Chat". A trademark or GitHub-name search was not done.

## Phases

Each phase is one or more small commits, with tests and docs with each change, and can be reverted on its own
(none changes the wire protocol 3, the stored data schema 6, or adds a dependency; if one has to, stop and ask).

### Phase 0: Safety net (Sunday 20)

- Push the five local commits to the private repository (needs the owner's yes). Wait for CI: tests, browser checks
  and the **Linux service rehearsal**, which has not run yet for the daily certificate check.
- Success: CI green on the pushed commit. If the Linux rehearsal fails, fix it before anything else.
- Must not be done yet: any publishing.

### Phase 1: Make the repository fit to be public (Sunday 20 to Monday 21)

1. Remove what a stranger should not find in the root: `LAN_Chat_Complete_Package.zip`, `lan_chat_package/`
   (planning documents), `spike/`, the hidden `.gate*.mjs`, `.accept1.mjs`, `.drive-phone.mjs`, `.openmac.mjs`,
   and `results/` logs with local paths. Move the per-phase reports and old roadmaps under `docs/history/`.
2. A deeper history scan (a real tool if one can be run offline, otherwise the targeted scan already done, widened to
   names, emails and addresses). Report what it found.
3. Add `CONTRIBUTING.md`, `SECURITY.md` (how to report a problem, what is in scope, the accepted risks),
   `CODE_OF_CONDUCT.md`, issue templates (bug, device report, question) and a pull request template.
4. README for a stranger: one sentence on what it is, a 20 second picture, "who it is for / who it is not for"
   (trusted LAN, no cloud, no accounts), three-command quick start from the release bundle, then the details.
   A plain "Limits and what was not tested" section.
- Success: a clean clone has no stray files; the README quick start works on a clean folder, timed; CI green.
- Must not be done yet: the public switch.

### Phase 2: Polish what people see first (Monday 21 to Tuesday 22)

1. Fix the two small things seen in the iPhone run: a stale "Connected" for over a minute after a phone went
   offline, and a code block typed on a phone arriving as plain text (find out first whether it is a fault).
2. A first-run pass from a clean folder with the release bundle: unpack, run, set the admin passcode at `/admin`,
   make a room, join from a phone, send a message and a file. Fix every point of confusion found. Light and dark,
   phone and desktop.
3. Refresh the screenshots in `docs/screenshots/` for the final look, and add the admin "Where people join" screen.
4. Optional, if the owner has half an hour: the real-device smoke on the iPhone and Pixel (QR join, a photo from the
   picker) against the final build. Whatever is not done goes in the limits section.
- Success: first-run pass with no confusing step; all checks green; screenshots match the build.

### Phase 3: Release 0.11.0 (Wednesday 23)

- Version bump, release notes, readiness page updated with exactly what was and was not tried, tag, GitHub release
  with the bundle and `SHA256SUMS` (rebuilt from a clean checkout, as for 0.10.3).
- Make the repository public (owner's yes), set its description, topics and website, enable issues and
  discussions, add the social preview picture.
- Success: a stranger can download the release, verify the checksum and run it; the repository page reads well.

### Phase 4: Product Hunt assets (Wednesday 23 to Thursday 24)

- Draft for the owner's approval: name, tagline (for example "Private team chat that runs on your own Wi-Fi. No
  cloud." is 56 of 60 characters), description (500), three topics, six gallery images at the size Product Hunt
  asks for, a 30 to 60 second demo (two browsers and a phone, one real conversation), the maker's first comment, and
  answers to the likely questions (why not Slack or Matrix, is it encrypted, what happens when the server stops,
  how do I install the certificate, why a local certificate).
- Create the launch as a draft and schedule it for 26 December 00:01 Pacific **only with the owner's clear yes**.
- Success: the draft shows no errors in Product Hunt's own preview; every claim in it is in the readiness page.

### Phase 5: Freeze and rehearse (Friday 25)

- No new features. Final CI on the release tag; a 30 minute soak with several browsers; a fresh-machine install
  from the public release; check the first-comment and the links; agree a response plan (who answers, what is a
  bug, what waits).
- A fix goes out only if it is a fault that stops someone joining or loses a message.

### Launch day (Saturday 26, 13:31 India time) and after

- Post the first comment; answer every comment within a few hours; triage issues into "fault", "question", "later".
  Claude can read the leaderboard and comments and draft replies; the owner posts them.
- The week after: a 0.11.1 for what the launch found, and the real-device pilot if the owner wants "ready for
  production" said without a caveat.

## Status

| Phase | State |
| --- | --- |
| 0 Safety net | **Done 19 Dec.** Six commits pushed to the private repo (`d3a0495`); CI green: verify, e2e, and the service rehearsal on Linux with the new daily certificate check (7 of 7). CI warns that Node 20 actions are deprecated (checkout, setup-node, pnpm/action-setup at v4): a workflow edit, which this token cannot push, so it needs the owner. |
| 1 Repository fit to be public | **Done 19 Dec, pending CI.** Removed the packaged plan (zip, two Word files, 15 generated mock-ups); moved the old test drivers and the old reports and roadmaps under `docs/history/`; added `CONTRIBUTING`, `SECURITY`, `CODE_OF_CONDUCT`, issue and pull request templates; README rewritten for a stranger. History scan of all 1,440 blobs: no private key, token, real email or public address; one local path in an old log (scrubbed in the tree, still in history). Commits carry the author address vignarajj@gmail.com. `spike/` stays because the dev server serves it. |
| 2 Polish | **Done 19 Dec, pending CI; the real-device smoke (item 4) is left to the owner.** A link whose other side stops answering now shows "Not answering, waiting…" (the iPhone case itself was not reproduced); a code fence survives a non-breaking space or Windows line ends (the phone case was not reproduced either); a first run from a fresh bundle in an empty folder worked, and found one trap, which the README and install guide now cover: a person testing alone with two browsers on one computer is refused by the one-device rule; screenshots retaken, with the admin's screen added, by `e2e/readme-shots.mjs`. |
| 3 Release 0.11.0 and public switch | **Release done 19 Dec:** tag `v0.11.0` on `8c671d0`, CI green, GitHub release (Latest) with the bundle and `SHA256SUMS`, built from a clean checkout of the tag. **The public switch is waiting for the owner.** |
| 4 Product Hunt assets | **Drafted 21 Dec, waiting for the owner's review:** text, answers, launch-day table, six gallery pictures, a demo GIF and video, a thumbnail, in `launch/` (not in git). Nothing is created on Product Hunt. |
| 5 Freeze and rehearse | **Started 21 Dec (early).** CI green on the release commit `59138b8` (tag `v0.11.3`). Fresh installs from the public release, as a stranger: the npm package `lanchat-wifi` and the GitHub bundle (checksum checked) both start, make their certificates and pass the install checks. A 30 minute soak on the public bundle: 360 of 360 messages held by every member, three server kills, no failed send. Launch text updated for `npx lanchat-wifi`; its GitHub links checked; `launch/RESPONSE_PLAN.md` written. Open: the maker's story and the maintenance answer (owner), the Product Hunt draft (owner's yes), the freeze itself from Friday 25. Also done out of order: npm publish (`lanchat-wifi`, after npm refused `lanchat` and `lanchat-server`, so 0.11.1 and 0.11.2 are tags only), the 0.11.3 release page, repository description, topics and private vulnerability reporting. |
| Launch | 26 December 2026, 00:01 Pacific |

## Definition of done

- Public repository with MIT licence, README, contribution and security files, issue templates, a tagged release with
  checksums, and CI green on the tagged commit.
- A first-run from a clean folder reaches a sent message in ten minutes without help.
- The launch text claims only what `docs/RELEASE_READINESS.md` says was tried, and names what was not.
- Launch scheduled by the owner's own account.
