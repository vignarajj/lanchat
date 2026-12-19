# Roadmap 0.9: admin controls, stickers and the emoji cursor

Written 2026-12-11. Status: **approved** with the recommended answers and built on `feat/admin-controls`.

## Goal

1. Only an admin creates rooms. Everyone else only joins.
2. The admin can change the app's name and logo.
3. The admin signs in with a 6-digit passcode. A forgotten passcode cannot be recovered, only reset.
4. The admin sets the largest file people can exchange.
5. The admin manages which rooms are visible.
6. More stickers and more notes.
7. After picking an emoji, the typing cursor stays to the right of it.

## What exists today

| Area | Today | Where |
|---|---|---|
| Server storage | None. Rooms live in memory; a restart loses them. No database. | `server/src/rooms.ts` |
| Creating a room | Anyone. Joining a code that does not exist creates it. | `RoomStore.join` |
| Room control | The creator owns it: lock, passcode, remove, delete, list nearby. Ownership passes to another member 30 s after the owner leaves. | `rooms.ts` |
| Chat history | In each person's browser. The server never sees messages or files. | `app/src/lib/db.ts` |
| File limits | Direct chat: 100 MiB on phones, no limit on computers with disk storage. Group chat: 25 MiB. | `device.ts`, `group-files.ts` |
| App name | Typed into the page in several places. Logo is a built-in icon. | `App.svelte`, `JoinCard.svelte`, `index.html` |
| Stickers | 8 faces, 8 notes, plus custom stickers from photos. | `stickers.ts` |

### Emoji cursor: reproduced on 0.8.0

Headless Chrome, typing `hello ` and picking two emoji:

| Case | Text | Cursor position (end is 10) |
|---|---|---|
| Desktop, picker closed afterwards | `hello 😀😃` | 0, the very start |
| Phone width | `hello 😀😃` | 6, left of both emoji |
| Desktop, clicked in the box first | `hello 😃😀` | 8, left of the second |

Cause (`Composer.svelte`): the emoji button takes focus, so `insertText` leaves the visible
cursor where it was, and `focus()` does not put the saved cursor back.

## Four things that shape the design

1. **Admin-only rooms need rooms saved on disk.** Today a restarted server gets its rooms back
   because members rejoin and recreate them. Once only the admin can create, that stops
   working, so the server must save rooms.
2. **There is no database to reset.** The plan adds one small settings file on the server.
   Reset deletes that file. It cannot erase chat history on other people's devices.
3. **Files travel device to device.** The server cannot block a large file. The app enforces
   the limit when sending and when receiving, which stops everyone using the app as shipped.
4. **The server will start storing names.** Saved rooms include room names and member names,
   so that a locked room still lets its members back in. Messages and files stay off the server.

## Decisions needed

Each has a recommended answer, used by the phases below unless changed.

| # | Question | Recommendation |
|---|---|---|
| 1 | One admin passcode, or several admin accounts? | One shared passcode. |
| 2 | Where is the first passcode set? | In the browser **on the server computer only**, so nobody else on the network can claim admin first. |
| 3 | What does "reset" erase? | Server settings, logo, saved rooms and the passcode. Each device keeps its own history. |
| 4 | May non-admins still manage a room? | Members may let in people who ask to join. Lock, room passcode, remove, delete and visibility are admin only. |
| 5 | File limit: one for everything, or per room? | One limit. Per room can come later. |
| 6 | May members still create group chats inside a room? | Yes. "Create" restrictions apply to rooms only. |

## Suggestions beyond the request

- **Include now:** write your own note (type a few words, pick a colour, send it as a sticker).
- **Include now:** "Add a room with this code" in the admin panel, so rooms people used before
  the upgrade keep the same code.
- **Include now:** admin can change the passcode from the panel.
- **Later:** switches for link previews, nearby rooms and AI assist (today set by the operator
  when starting the server); default disappearing-message time; allowed file types.
- **Not advised:** letting the admin read messages. It would break the app's core promise.

## Plan check (2026-12-11)

Checked against the code before building. Verdict: ready, with these corrections folded into the phases.

| Finding | Correction |
|---|---|
| The app creates a room by joining a new code, so refusing that would break "Create" | The admin creates a room through a server call, then joins it |
| Existing server tests and the spike server rely on join-creates-room | The old behaviour stays when the server is started without an admin store |
| "Server computer only" setup misses a browser using the computer's own LAN address, and trusts a reverse proxy | Local means loopback or one of the machine's own addresses, and no forwarding header |
| A web page open on the server computer could claim first-time setup | Admin calls require an allowed `Origin` and a JSON body |
| A server with no screen cannot do browser setup | `admin set-passcode` and `admin reset` commands, refused while the server is running |
| The dev app runs on another port | Admin calls answer CORS preflight for the dev origins only |
| Old tabs would sit on a "no such room" error | Protocol version 2; `package.mjs` and `verify-bundle.mjs` follow |
| The creator rule and ownership hand-over make no sense with an admin | In admin mode, owner controls belong to admin connections and never pass to a member |
| A restarted server would lock members out of locked rooms | Member and removed lists are saved with the room |

## Phases

One commit per phase. Merge to `main`, no pull request, as before.

### Phase 0: emoji cursor (S)

- Keep the saved cursor after the inserted emoji; `focus()` restores it.
- Closing the picker returns focus to the message box on computers; phones keep the keyboard closed.
- **Done when:** the three cases above end with the cursor at 10, and several emoji stay in order.
- **Tests:** cursor logic unit test; the three browser cases.
- **Revertible:** yes. Can ship alone.

### Phase 1: admin sign-in and reset (M, highest risk)

- Settings file under a `DATA_DIR`, written atomically, readable only by the server's user.
- Passcode: 6 digits, stored as a salted `scrypt` hash (built into Node, no new dependency).
- First-time setup accepted only from the server computer.
- Wrong tries: 5, then a wait that doubles, counted per address and overall. The server computer
  is never locked out overall, so nobody can lock the admin out for good.
- Admin session token held in memory; a server restart means signing in again.
- Reset command run on the server computer, which asks for confirmation.
- **Done when:** setup, sign-in, lockout, change passcode and reset all work, and the passcode
  appears in no log, response or file.
- **Tests:** each rule above, including refused setup from another address.
- **Not yet:** no change to who can create rooms.

### Phase 2: admin-only rooms (L)

- Server refuses to create a room without an admin session; unknown codes get "No such room".
- Rooms are saved and survive restarts; they no longer disappear when empty.
- Join screen: others see Join, Nearby and Recent. The admin also sees Create.
- Raise the protocol version so tabs still on the old app are told to reload.
- **Done when:** a non-admin cannot create a room even with a hand-written request, and a room
  survives a restart with its lock and passcode.
- **Tests:** server refusal paths, save and reload, damaged settings file.
- **Not yet:** no management panel.

### Phase 3: room management (M)

- Admin panel listing all rooms: people online, listed or hidden, locked, passcode.
- Create, add by code, rename, show or hide in nearby rooms, lock, set passcode, delete.
- `ROOM_DISCOVERY=off` still overrides everything.
- **Done when:** each action takes effect for connected people without a reload.
- **Tests:** each action, and refusal without an admin session.

### Phase 4: name and logo (M)

- Server publishes name and logo; sign-in screen, sidebar, tab title and icon, invite screen use them.
- Logo: PNG, JPEG or WebP, resized to 256 px. No SVG, which can carry scripts.
- Internal storage names, the protocol and history files keep "lanchat", so nothing is lost.
- **Done when:** a rename shows on a second device, and removing the logo restores the default.
- **Tests:** name length and character rules, image type and size rules.

### Phase 5: file size limit (S to M)

- Admin picks a limit (10 MB, 25 MB, 100 MB, 500 MB, 2 GB, no limit).
- The effective limit is the smaller of this and the device's own limit. Group chat stays at
  25 MiB at most.
- Sender is told before sending; receiver refuses an oversized offer.
- **Done when:** both ends refuse a file over the limit in direct and group chats.
- **Tests:** limit calculation, send refusal, receive refusal.

### Phase 6: stickers and notes (M)

- Faces 8 to about 24, notes 8 to about 24, a new work pack (Review?, Merged, Bug, Ship it).
- Write your own note: sent as a custom sticker image, so no protocol change.
- All artwork original and built in. Nothing downloaded.
- **Done when:** every sticker draws on both devices and a long note fits its bubble.
- **Tests:** unique IDs, note text limits, encoded size within the message limit.
- **Revertible:** yes. Independent of phases 1 to 5.

### Phase 7: release 0.9.0 (S)

- Operator runbook (data folder, backup, reset, rollback), user guide, release notes, screenshots.
- Upgrade note: rooms from 0.8 are not carried over; the admin adds their codes again.
- Run the browser suites against the packaged build.

## Risks

| Risk | Effect | Response |
|---|---|---|
| 6-digit passcode guessed over the network | Someone takes admin | Growing waits, overall limit, logged attempts without the digits |
| Someone with access to the server computer reads the file | Passcode can be cracked offline | Accepted: they can already reset. Say so in the runbook |
| Settings file damaged | Rooms and settings lost | Atomic writes; the server refuses to start instead of silently starting blank |
| Admin forgets the passcode | Rooms and settings gone after reset | Warn at setup; document backing up the data folder |
| Rooms from before the upgrade vanish | People cannot rejoin | "Add a room with this code" |
| Rollback to 0.8 | 0.8 ignores the file; anyone can create rooms again | Note in the runbook |

## Status

| Phase | Work item | Status | Tests | Docs | Commit |
|---|---|---|---|---|---|
| 0 | Emoji cursor | Done | Yes | Yes | 33d544f |
| 1 | Admin sign-in and reset | Done | Yes | Yes | 775d341 |
| 2 | Admin-only rooms | Done | Yes | Yes | 032dffb |
| 3 | Room management | Done | Yes | Yes | b79ee0d |
| 4 | Name and logo | Done | Yes | Yes | a82fb10 |
| 5 | File size limit | Done | Yes | Yes | 60aaf89 |
| 6 | Stickers and notes | Done | Yes | Yes | 12ab659 |
| 7 | Release 0.9.0 | Done | Yes | Yes | a73640e |

## Done when

All seven goals work in a browser from the packaged build with an admin and a non-admin, the
tests, type checks, build and network audit pass, and the documents match.

## Next step

The packaged build was tested on 2026-12-11 in ego lite with an admin and two
other people. It found one older fault, fixed in 67b1de3: the chat preview line
carried a disappearing message into exports. Not tested: real phones, Safari and
Firefox.
