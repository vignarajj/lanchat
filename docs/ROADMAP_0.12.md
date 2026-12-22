# LAN Chat 0.12: games, polls, notes and pinned chats

Final plan, Monday 21 December 2026. Status: **built, merged, tagged and released on GitHub on 22 December**; the npm publish is still open.
Release target: **Thursday 24 December**, feature freeze Friday 25. Product Hunt day is Saturday 26 December, or later if 0.12 is late.

## 1. Goal

Add four things to 0.11.3 without changing how chat, groups, files, the server or the stored chat data work today:

1. **Games for two people**: tic-tac-toe and connect four, started from a chat or group by inviting one person. Moves travel over the direct links that already exist; the server carries nothing. A game can be left and resumed later.
2. **Polls in groups**: a question with 2 to 6 choices, one changeable vote per member, results counted on every device.
3. **Notes**: a private notes area on each device for text, code and JSON, with "Save to notes" on a message and on the code-block bar.
4. **Pin chat**: a chat or group stays at the top of the list.

## 2. What was removed, and why

The plan was checked against the code for risk and feasibility. These items were taken out or reduced:

| Removed or changed | Why | Where it goes |
|---|---|---|
| **Dots and boxes** | About 50% likely to fit; the only item with three or four players, so it adds the most new rules and board work | Next release |
| **Ludo, chess, draw and guess** (earlier ideas) | Too large for four days | Later releases |
| **Database schema 7** | One-way: after the upgrade 0.11.3 could not open the data. Replaced by a separate notes database (section 8), so schema 6 and the chat data are untouched and rollback stays safe | Not needed |
| **Notes inside "Export all chats"** | Would change the versioned export format. Notes get their own "Export notes" file instead | Done as a separate file |
| **Open "join" for a game in a group** | Two people pressing Join at once is a race that needs a tie-break. Replaced by an invite that names one person | Done as a named invite |
| **Search within notes** | An extra, not needed to save and read notes | Later |
| **Long-press and right-click menu on messages** | Clashes with text selection on iPhone Safari and cannot be tested on a real phone this week | Replaced by a small icon (decision below) |
| **Games and polls in a chat that has a disappearing timer** | A poll question or a game would outlive the timer, or the game would vanish mid-play | Not offered there, with a hint |
| **Anonymous or multiple-choice polls** | Not asked for | Later |

The "four people" idea is gone for now: both games are for two people. In a group, everyone else can watch the board for free, because moves reach every member.

## 3. Decisions recorded

| # | Decision | By | Reason |
|---|---|---|---|
| 1 | "Save to notes" on an ordinary message is a **small icon on each message**: shown on hover or keyboard focus on computers, faint and always visible on phones. Code blocks also get a **Save** button on their bar. | Owner, 21 Dec | No gestures, so it can be tested; lowest risk of the three options offered |
| 2 | Drop dots and boxes; keep tic-tac-toe, connect four, polls, notes, pin | Owner, 21 Dec ("remove anything high risk and low feasibility") | See section 2 |
| 3 | Notes live in a **separate database** `lanchat-notes` (version 1), not in the chat database | Planner, on the owner's low-risk instruction | Chat data and schema 6 untouched; a failure to open notes cannot affect chat; older versions ignore it |
| 4 | Game invites name one opponent | Planner | Removes the join race |
| 5 | Games and polls are not offered where a disappearing timer is on | Planner | See section 2 |
| 6 | Poll votes show who voted; the maker can close a poll; at most 5 pinned chats; a note holds up to 256 KiB, 500 notes in all | Planner defaults | Small, easy to change; not decided by anything above |

## 4. Feasibility

- Overall: **High** for this reduced scope (confidence about 85% that every phase fits by Thursday; about 90% for the first five phases). These are estimates from reading the code, not from building.
- Constraints: four working days; large shared files (`App.svelte` 1697 lines, `session.ts` 1340, `messaging.ts` 1055, `groups.ts` 981); browser checks that were flaky on CI before (keep new ones few and wait on conditions); the launch freeze.
- Recommendation: **Proceed.** Work on a branch; ship 0.12.0 only if every phase in it is green, otherwise launch on 0.11.3 and ship 0.12 afterwards.

## 5. Stack and repository context

- Node 26, TypeScript, pnpm workspace: `app/` (Svelte 5, Vite, Tailwind 4), `server/`; Vitest (801 tests); headless-Chrome browser checks in `e2e/` (20, run by `pnpm e2e` and in CI); `pnpm typecheck`, app `check` and build.
- Release model: bump versions, notes, readiness page, tag, `pnpm package`, `pnpm package:npm` (package `lanchat-wifi`), rehearse, owner publishes to npm.
- Facts the plan relies on, each read in the code on 21 Dec:
  - `decodeFrame` in `wire.ts` copies direct `msg` and `group-msg` frames with `{ ...o }`, so an extra optional field survives parsing. The receiving code in `messaging.ts` and `groups.ts` builds the stored record from named fields only, so an older version drops an unknown field and shows the message `text`. Payload version stays `v: 1`; the signalling protocol stays 3.
  - A group message from a non-member is dropped (`groups.ts` `receive`: peer and `frame.sender` must be members). Groups send to every member over the pairwise links, keep a message on the author's device until a member's link opens, and catch members up with `group-have` (latest 500 ids). Direct chats queue up to 100 messages per person.
  - A stored message or conversation may carry extra optional fields without a schema change.
  - Where a hidden message would show up, all read: direct receive `messaging.ts handleMessage` (preview, unread +1, record, ttl), direct send (ttl, preview, around line 313), `previewOf` (the list preview is rebuilt from the last message), group receive `groups.ts handleMessage` (preview, unread, a sound for anything under 30 seconds old via `onMessage`), group send `sendText`, both `messageFrame` builders, `search.ts` line 37 (already skips system, sticker and timer messages), the `ChatView` timeline rows. Disappearing timers apply only to direct chats (`ttl` is set from the conversation's timer). "Export all chats" exports stored messages as they are, which is fine. `digest.ts` is file hashing and is not involved.
  - Long messages are cut into pieces; an app message is under 2 KiB, so it is never cut.
  - `DataControls.clearAll` has an `afterClear` hook where erasing notes can be added. `devtools.ts` (`runTool("json", …)`) and `code-blocks.ts` / `highlight.ts` already format and highlight JSON and code; `decorateCode` builds the code bar (Wrap, Copy, Explain).
  - `ChatView` has no per-message menu today; the only message buttons are Retry and Cancel on a queued message. The new Save icon is a new, small element on each message row.
- Unknown (stays unknown until tried): how the boards feel by touch on real phones; Linux by hand; other browsers.

## 6. Risks

| Risk | Likelihood / impact | Mitigation | Detected by |
|---|---|---|---|
| A game or poll message leaks into a preview, an unread count, a sound, search or a notification | Medium / High | One helper `isAppMessage` at each place listed in section 5, with a test per place | Unit tests per place; browser check that a chat holding only a finished game shows no move lines |
| An away member misses messages (catch-up window 500, direct queue 100) | Medium / High | **Every move carries the whole move list** (under 45 small numbers); the board is a replay of a validated list, so any one later move rebuilds the game | Unit test: lose all moves but the last, state still correct; browser check: reload and resume |
| Notes database fails to open (private mode, blocked storage) | Low / Low | It is opened only when Notes is used and its failure shows a message in Notes only; chat never depends on it | Unit test with a failing open; browser check |
| Erase leaves notes behind (privacy) | Low / High | "Erase everything" deletes the notes database through `afterClear`; a test proves it | Unit test and browser check |
| Time runs out | Medium / High | Branch; strict order; cut line Wednesday night; Thursday morning is a buffer; go or no-go Thursday 18:00 IST | Daily status tracker |
| Big shared files cause trouble | Medium / Medium | New logic in new modules and components; `App.svelte`, `session.ts`, `messaging.ts`, `groups.ts` get small hooks only | Diff size per commit |
| New browser checks are flaky on CI | Medium / Medium | Only three new checks (a game with a reload, a poll with a late member, notes with erase); wait on conditions, not time; connect four is covered by unit tests plus one smoke move | Two clean CI runs before the tag |
| Boards are hard to use on a phone | Medium / Medium | Boards sized to the container, tap targets at least 44 px, checked at 390 px; real phones stay untested and the readiness page says so | Browser check at phone width |
| A launch-week bug in 0.11.3 needs a fix while 0.12 is open | Medium / Medium | 0.12 stays on a branch; 0.11.4 fixes ship from `main` and are merged into the branch | Branch state |
| Launch text overclaims | Medium / High | Launch text is changed only from what passed; untested items are listed | Readiness page |

Trade-off: carrying games and polls inside ordinary messages (not new frame kinds) reuses ordering, offline delivery, acknowledgements and catch-up, which is what makes four days possible. The cost is that moves are stored as hidden messages, so every place that reads messages must skip them (the first risk above).

## 7. Approaches considered

- **A. New frame kinds.** Cleaner protocol, but away members receive nothing, so resume needs new storage and sync. Effort L. Rejected.
- **B. An optional `app` field on existing direct and group messages (chosen).** Feasibility High, effort M.
- **C. Games in direct chats only.** Held in reserve if the group path proves harder than it looks.

Recommended: **B** with the whole move list in every move. Trading away a cleaner protocol, and keeping move messages in stored history (hidden from the person, present in a full export).

## 8. Execution plan

Work on a branch `release/0.12` from `main`. One commit per phase, tests and docs in the same commit, explicit `git add` paths, no push without the owner's yes. Each phase ends with `pnpm test`, `pnpm typecheck`, app `check` and build green. Every phase can be reverted by reverting its commit.

### Phase 0: Baseline (Mon 21, about 1 hour)
- Create the branch from `main`. Run the full checks and `pnpm e2e` once; record 801 tests and 20 browser checks as the baseline.
- Success: baseline recorded and green. Revertible: yes (nothing changes).
- Must not be done yet: feature code.

### Phase 1: The app-message carrier (Mon 21)
- 1.1 `wire.ts`: optional `app` on `msg` and `group-msg`; strict validation (allow-list of kinds, 2 KiB cap, field types); a bad `app` costs the field, not the message. Document in `docs/payload-events.md`.
- 1.2 `storage.ts`: `app?` on `MessageRecord`; `isAppMessage`. Send and receive in `messaging.ts` and `groups.ts` (`sendApp`) reuse queue, acks and catch-up; both `messageFrame` builders include `app`.
- 1.3 Skip app messages for previews, unread, sounds, search and the timeline (moves show nothing; a plain placeholder stands in for invites and polls until Phases 2 and 3). Moves get no timer.
- Depends on: 0. Must complete before: 2, 3. Revertible: yes.
- Success: two test sessions exchange an app message directly and in a group; an away member gets it later; a chat holding only app messages shows no preview, no search hit and no extra unread.
- Tests: wire validation (good, oversize, wrong kind, hostile); one test per place in section 5; catch-up; an older-parser test (`app` ignored, text shown).
- Docs: `docs/payload-events.md`; a short decision note in `docs/decisions/`.
- Must not be done yet: any game or poll rules, so the carrier is reviewed alone.

### Phase 2: Game framework and tic-tac-toe (Mon 21 to Tue 22)
- 2.1 Pure rules module: a game is `start`, `legal`, `apply`, `winner`, and a **replay** that validates a whole move list from the start. Tic-tac-toe on it. No UI code inside.
- 2.2 Invite one named person (in a direct chat that is the other person); accept, decline, cancel; moves; resign; resume. The invite sender plays first. A longer valid list wins; two different lists of equal length keep the first seen. Other group members only watch.
- 2.3 UI: "Play" beside the composer's attach menu (hidden, with a hint, where a disappearing timer is on); invite card; board; whose turn; result; rematch; the list preview says "Your turn".
- 2.4 Browser check: two people play to a win; one reloads mid-game and resumes; a third member of the group watches.
- Depends on: 1. Must complete before: 6. Revertible: yes (cards disappear; moves stay hidden).
- Success: a finished game on two real pages; reload and resume work; the board is readable at 390 px.
- Tests: every win line, draw, illegal move, out of turn, a forged move list rejected, away member with lost moves, invite to a non-member refused.
- Docs: user guide page "Play a game".
- Must not be done yet: connect four, so it must reuse the framework unchanged. If it needs a framework change, that is a finding to report.

### Phase 3: Polls in groups (Tue 22)
- 3.1 Rules: poll shape; one vote per member by the author's latest sequence; non-members ignored; the maker closes; results are a pure function of the messages.
- 3.2 UI: "Poll" in the group composer menu; poll card with bars and who voted; change vote; close.
- 3.3 Browser check: three members vote, one changes a vote, one is away and sees the right result after returning.
- Depends on: 1. Revertible: yes.
- Success: every member of a test group shows the same tally, including the late one.
- Tests: tally (change, duplicate, non-member, after close, forged voter).
- Docs: user guide "Polls".
- Must not be done yet: anonymous or multiple-choice polls.

### Phase 4: Pin chat (Tue 22)
- Optional `pinnedAt` on conversation and group records; a pin action in the chat header and the list; pinned items sort first (`App.svelte` line 229); at most 5.
- Depends on: 0. Revertible: yes (the field is ignored).
- Tests: order, the limit of 5, survives reload (add to an existing browser check). Docs: user guide.
- Must not be done yet: pinning single messages.

### Phase 5: Notes (Wed 23)
- 5.1 `notes-db.ts`: its own database `lanchat-notes`, version 1, one store `notes` (`id`, `title`, `body`, `kind` text, code or json, `lang`, `source`, `createdAt`, `updatedAt`); opened only when Notes is used. The chat database and schema 6 are not touched.
- 5.2 Store functions and limits (256 KiB a note, 500 notes); tests with fake IndexedDB.
- 5.3 Notes screen: list, editor that saves as you type with a visible "Saved", code highlighting, "Format JSON" (reuses `devtools.ts`), Copy, Delete, "Export notes" (a JSON download).
- 5.4 Save: a Save button on the code-block bar, and the small Save icon on each message (decision 1).
- 5.5 "Erase everything" deletes the notes database (through `afterClear`).
- Depends on: 0. Revertible: yes; notes already saved stay in their own database, unseen by older versions.
- Success: a note saved from a message survives a reload; erase removes it; the upgrade from 0.11.3 data keeps every chat (`e2e/rehearsal-upgrade.mjs`); a failed notes open leaves chat working.
- Tests: store, limits, save from message and from a code block, erase, failed open; one browser check.
- Docs: user guide, `RELEASE_NOTES`.
- Must not be done yet: syncing notes between devices (nothing leaves the device).

### Phase 6: Connect four (Wed 23)
- Rules on the framework (7 by 6, gravity, four in a row, draw), board UI, unit tests, one smoke move in the browser at phone width.
- Depends on: 2. Revertible: yes. Docs: user guide.

### Cut line: Wednesday 23 December, night
Check the tracker. If Phases 1 to 5 are green, Phase 6 may ship. If not, drop **connect four first**, then notes' "Format JSON" and "Export notes", and write down what was dropped. Thursday morning is held as a buffer, not a feature day.

### Phase 7: Release 0.12.0 (Thu 24)
- Merge only after all included phases are green. Bump versions as in 0.11.x; `RELEASE_NOTES`; `docs/RELEASE_READINESS.md` (what was tested, what was **not**); README feature list limited to what passed.
- Full checks, `pnpm e2e` twice clean, bundle and npm package from a clean worktree of the tag, `pnpm npm:rehearse`, the upgrade rehearsal, a fresh 30-minute soak, `pnpm network:audit`, `pnpm backup:verify`.
- Owner steps: approve the push and tag; publish to npm from their own terminal; create the GitHub release.
- Go or no-go: **Thursday 18:00 IST.** Not green means no 0.12.0 before launch.
- Must not be done yet: Product Hunt text changes (Friday, from what passed).

**Sequence:** 0, 1, then 2 with 4 beside it, 3, 5, 6, cut line, 7.

| Day | Phases |
|---|---|
| Mon 21 | 0, 1, start 2 |
| Tue 22 | finish 2, 3, 4 |
| Wed 23 | 5, 6, cut line at night |
| Thu 24 | buffer, 7, go or no-go 18:00 IST |
| Fri 25 | freeze; fixes only if joining breaks or a message is lost; update the Product Hunt draft |

## 9. Status tracker

| Phase | Work item | Ref | Status | Tests | Docs | Commit | Notes |
|---|---|---|---|---|---|---|---|
| 0 | Baseline | | Done | Yes | Yes | Yes | 22 Dec: 801 of 801 tests, typecheck, app check (0 errors), build and 20 of 20 browser checks passed on `69fb76d` |
| 1 | App-message carrier | | Done | Yes | Yes | Yes | The cap on `app` is 4 KiB, not 2: a full poll in a wide script does not fit in 2 |
| 2 | Game framework and tic-tac-toe | | Done | Yes | Yes | Yes | The button sits with the composer tools, under the box. Board checked at 390 px in headless Chrome, not on a real phone |
| 3 | Polls in groups | | Done | Yes | Yes | Yes | |
| 4 | Pin chat | | Done | Yes | Yes | Yes | The pin button is in the chat header; the list shows a pin mark |
| 5 | Notes (separate database) | | Done | Yes | Yes | Yes | |
| 6 | Connect four | | Done | Yes | Yes | Yes | |
| 7 | Release 0.12.0 | | In progress | Yes | Yes | Yes | GitHub release published 22 Dec; npm waits for the owner's login |

## 10. Definition of done

- Every included phase done; unit tests (801 plus new), `typecheck`, app `check` and build pass; every browser check passes, including the three new ones, on two clean CI runs.
- An upgrade from 0.11.3 data keeps every chat and file; rolling back to 0.11.3 opens the same data.
- A 30-minute soak on the 0.12.0 bundle passes; `network:audit` shows no new outbound traffic; no new dependency; the CSP is unchanged; protocol 3 and schema 6 are unchanged.
- Docs and release notes match what shipped. The readiness page lists what was not tested: real phones (QR join, photo pick, boards by touch), Linux by hand, other browsers.

## 11. What the owner needs to provide

- The go to start Phase 0.
- Thursday: approval to push and tag; the npm publish from their own terminal; the GitHub release.
- Friday: the final launch day, and the Product Hunt draft updates, which are written only from what passed.
