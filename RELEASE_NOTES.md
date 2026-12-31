# LAN Chat release notes

Newest first. Each version says what changed for the people using it, what to do when upgrading, and what has
not been tried. Work that is not in a version yet goes under "Not yet released" at the top, and the release
commit renames that heading to the version. The published downloads are on
[GitHub releases](https://github.com/vignarajj/lanchat/releases); what was tested for each version is in
[docs/RELEASE_READINESS.md](docs/RELEASE_READINESS.md) (the current one) and
[docs/history/RELEASE_READINESS_HISTORY.md](docs/history/RELEASE_READINESS_HISTORY.md) (earlier ones).

| Version | Date | State |
| --- | --- | --- |
| [0.14.1](#0141) | 31 Dec 2026 | Prepared, not published. A named room is shown by its name |
| [0.14.0](#0140) | 31 Dec 2026 | Released on npm and tagged on GitHub. New workspace, rejoin PIN, signed messages, encrypted storage and app lock |
| [0.13.0](#0130) | 22 Dec 2026 | Released, on GitHub and npm. Reply, reactions, notes search, dice and coin |
| [0.12.0](#0120) | 22 Dec 2026 | Released, on GitHub and npm. Games, polls, notes and pinned chats |
| [0.11.3](#0113) | 21 Dec 2026 | Released. Install with npm (package `lanchat-wifi`); a README with a demo and an animated picture |
| [0.11.2](#0112) | 21 Dec 2026 | Tagged, never on npm: the package name was refused. Same code as 0.11.3 |
| [0.11.1](#0111) | 21 Dec 2026 | Tagged, never on npm: the package name was refused. Same code as 0.11.3 |
| [0.11.0](#0110) | 19 Dec 2026 | Released. The admin sees where people join, the certificate renews itself, the repository is ready to be public |
| [0.10.3](#0103) | 18 Dec 2026 | Released. One name and one device per room, the admin at /admin, certificate help on the main page |
| [0.10.2](#0102) | 18 Dec 2026 | Released. One fix to the certificate script |
| [0.10.1](#0101) | 17 Dec 2026 | Released. Phone fixes, diagnostics file, install and troubleshooting pages |
| [0.10.0](#0100) | 14 Dec 2026 | Prepared, not published on its own |
| [0.9.0](#090) | 11 Dec 2026 | Prepared, not published on its own |
| [0.8.0](#080) | 11 Dec 2026 | Prepared, not published on its own |
| [0.7.0](#070) | 10 Dec 2026 | Tagged |
| [0.6.0](#060) | 9 Dec 2026 | Tagged |
| [0.5.0](#050) | 8 Dec 2026 | Tagged |
| [0.4.0](#040) | 4 Dec 2026 | First pilot candidate |

## 0.14.1

No change to the signaling protocol (still 4), the chat data (schema 8) or the dependencies.

- **The room's name is shown.** A named room is now called by its name in the chat list, the top bar, the welcome
  screen, People and the invite dialog, with the code under or beside it. Before, only the code was shown. A room
  with no name looks as before.

**Upgrading:** replace the program, restart it and have everyone reload. Nothing stored is converted.

**Not tried:** this on real phones.

## 0.14.0

Signaling protocol 4 (was 3) and chat data schema 8 (was 6). The [workspace gallery](README.md#a-look-at-it) and [user guide](docs/USER_GUIDE.md) show this version.

**Before upgrading from 0.13.0:** back up `data/`, and have people export any chat they cannot lose. Then replace the program, restart it and have everyone reload. Each person chooses a PIN on their first join, and what their browser has stored is converted the first time it opens. **There is no going back:** 0.13.0 cannot open the converted storage, and an older server drops the saved PINs.

- **A PIN to join from another browser.** Everyone chooses a 6-digit PIN the first time they join. With your name and PIN, another browser gets your seat, even where the server allows one session per IP. Knowing someone's name or profile id no longer lets anyone act as them. The admin can reset a forgotten name. See [your PIN](docs/USER_GUIDE.md#your-pin) and [what it does not protect](SECURITY.md#who-is-joining-device-keys-and-the-rejoin-pin).
- **One person per IP is now off by default** (on in 0.13.0), so people behind one address, or two browsers on one computer, can each join under their own name. To keep the old limit, start the server, or run `lanchat service install` again, with `ONE_USER_PER_IP=on`.
- **Verify a device.** In **People → Verify device**, compare the codes with the other person. Direct and group messages are signed, and a shield marks those from a device you verified. See [what a shield does not tell you](SECURITY.md#device-verification-from-0140).
- **App lock.** Settings → App lock asks for a passphrase before your chats, files and notes open in this browser. It locks after 15 minutes without use, when you press **Lock now**, and when the page is closed. A forgotten passphrase cannot be recovered. See [what it does not protect](SECURITY.md#what-this-does-not-protect).
- **Stored messages, files, statuses, stickers and notes are now encrypted** in the browser. Existing ones are converted the first time the new version opens. This cannot be undone: older versions cannot open the converted data.
- **Exports are encrypted with a passphrase** unless you choose **Save without encryption**. Import accepts both kinds. Notes can now be imported as well as exported.
- `pnpm check:hostname` checks a trusted hostname and its certificate before you send people to it.
- Stalled chats retry when you return to the tab or regain network access. You can also use **People → Retry connection** without reloading the room or interrupting working links.
- A compact navigation rail, collapsible chat sections, a left-aligned timeline and conversation details make it easier to follow a busy room. Use Ctrl+K or ⌘K to search.
- Under **Settings → Appearance**, choose a workspace palette, custom primary colour, message size, compact spacing and desktop previews. A live example shows the changes before you leave Settings.
- The palettes are Iris (the default), Tide, Azure, Fern, Persimmon and Slate, and the light and dark backgrounds take a light tint from the one you pick. A palette saved by an earlier 0.14.0 build moves to its replacement; a primary colour you picked yourself stays.
- A poll now keeps its question and choices when a send fails. The Send poll button waits for the first submission to finish before allowing a retry.
- Link previews now require the host to set `LINK_PREVIEWS=on` and the sender to request a preview. Reload all clients after upgrading.
- Disappearing messages no longer offer saving to notes, replies or reactions. New chat exports strip older reaction quotes. Existing notes and backups are unchanged.
- Failed sends retain drafts. Group delivery and receipts wait for local storage to succeed. Import restores chat pins and valid games, polls and reactions.
- Join and admin forms check room codes locally. Narrow screens expose extra chat actions under **+**.
- **Upgrading a service on a Mac no longer stops the server.** `lanchat service install` over a running service
  failed with "Bootstrap failed: 5" and left the server off (also in 0.13.0). It now waits for the old server to stop.
- **Firefox no longer stays on "Rejoining room" after a reload.** The app waited for an answer to Firefox's question
  about keeping data before it rejoined (also in 0.13.0).
- **Help when someone cannot be reached.** If a direct link has not opened after 20 seconds, People now says who it
  is, which side the cause is more likely on, and what to try: restart the browser, allow it to use the local
  network, turn off a VPN. Before, it said "Connecting…" with no end.

- **Narrow phones and large text.** The top bar keeps the whole workspace name and wraps its buttons instead of
  cutting the name or scrolling sideways.
- From this version on, a page left open through a later server update says to reload, with a **Reload** button.
  Pages still on 0.13.0 do not, so have everyone reload.
- A new certificate authority gets a name of its own, so Firefox can warn and carry on instead of stopping on a
  device that already trusts another LAN Chat server. Existing authorities keep their name.
- The licence texts of the included libraries ship in `THIRD_PARTY_NOTICES.txt`.
- On an iPhone, iOS may offer a strong password on a PIN field. Tap × and type the PIN.

**Reliability checks** · The [automated suite](docs/LAUNCH_CHECKLIST.md#reliability-tests) exercises reconnects, offline queues, group recovery and interrupted file transfers. [Recorded results](docs/RELEASE_READINESS.md#published-release-0140) include a 32-minute recovery run and a 500 MB transfer.

**Not tried:** this version on real phones or a second computer (the [device pilot](docs/PILOT_SCRIPT.md) was skipped; Safari ran only in the iOS Simulator and Firefox only as a test build), a real iPad, a screen reader, or a trusted hostname with a real domain. No outside security review.

## 0.13.0

No change to the signaling protocol (still version 3), the chat data (still schema 6) or the dependencies.

- **Reply with a quote:** the first line of the message is quoted above your answer.
- **Emoji reactions:** six to choose from, one per person on a message, in chats and groups. Not offered where a
  disappearing timer is on.
- **Search in notes:** by the words in a note's title, text or language.
- **Dice and coin:** **Roll a die** and **Toss a coin** beside the games. The result is an ordinary message, so it
  could also be typed by hand: for who goes first, not for anything that matters.

**Upgrading:** replace the program and restart. Nothing stored is converted. People on 0.12.0 (or after a rollback
to it) see a reaction as a short text message such as "Reacted 👍 to: Lunch?". Replies, dice and coins look the
same to them.

**Not tried:** any of this on real phones, browsers other than Chrome.

## 0.12.0

No change to the signaling protocol (still version 3), the chat data (still schema 6) or the dependencies.

- **Games for two:** tic-tac-toe and connect four, from a chat or group. Invite one person; others in a group can
  watch; a game is still there after you leave and come back. Friendly play: a changed browser could cheat.
- **Polls in groups:** 2 to 6 choices, one vote each that can be changed, closed by whoever asked.
- **Notes:** your own text, code and JSON, saved from a message or a code block. They stay in the browser, in
  their own database; **Export notes** saves them and **Clear all history** removes them.
- **Pin a chat or group** to the top of the list (up to five).
- Games and polls are not offered where a disappearing timer is on.
- Fixed: on a computer, a message arriving no longer moves the cursor back to the message box.

**Upgrading:** replace the program and restart. Nothing stored is converted. People on an older version (or after
a rollback to 0.11.3) see game moves, invites and votes as short text messages; notes stay where they are, unseen
by the older version.

**Not tried:** the boards by touch on real phones, Linux by hand, browsers other than Chrome.

## 0.11.3

Built on 0.11.0. No change to the signaling protocol (still version 3), the stored data (still schema 6) or the
dependencies (the package asks for the same `ws`). 0.11.1 and 0.11.2 were tagged and put on GitHub but never published
to npm: npm refused the names `lanchat` and `lanchat-server` as too close to the existing `lan-chat` and
`lan-chat-server`. The package is called `lanchat-wifi` (the command it installs is still `lanchat`). 0.11.3 has the
same code as those two and changes only the package name and the commands that use it.

- **Install from npm.** `npx lanchat-wifi` starts the server and `npm install -g lanchat-wifi` then `lanchat service install`
  keeps it running. Data and certificates are kept in `~/.lanchat`, so upgrading the program never touches them.
  The package is built from the release bundle (`pnpm package`, then `pnpm package:npm`). Tried: installed into a
  scratch folder, started, the nine bundle checks passed, `npx` from the tarball printed the version, and the service
  rehearsal passed 7 of 7 against the installed package on macOS. Not tried: Linux by hand, `npx` from the registry
  until it is published, an upgrade over an older global install.
- **A README with a demo, an animated picture of how it works and a clickable gallery.**

## 0.11.2

Tagged only; the npm package was named `lanchat-server`, which npm refused. Same code as 0.11.3.

## 0.11.1

Tagged only; the npm package was named `lanchat`, which npm refused. Same code as 0.11.3.

## 0.11.0

Built on 0.10.3. No change to the signaling protocol (still version 3), the stored data (still schema 6) or the
dependencies, so going back to 0.10.3 needs only the older bundle. Still not run in the planned session on several
real devices: see `docs/RELEASE_READINESS.md`.

- **The admin sees where people join.** The admin screen has a "Where people join" list: this computer's
  addresses as people type them, whether the server certificate names each (a missing one means a browser
  warning), a Copy button and a QR code. It is read-only.
- **The certificate looks after itself.** Run as a service, the server checks its certificate every day
  (`CERT_RENEW_CHECK_SECONDS`) and renews it when it nears its end or this computer's address changed. The running
  server loads the new one within minutes, and devices need nothing. Not tried: how phones resolve a
  `.local` name, which `docs/SERVER_OPERATIONS.md` offers as another way to survive an address change.
- **A link that stops answering says so.** When a browser stops hearing the other side (their Wi-Fi went away), the
  People screen shows "Not answering, waiting…" until the link recovers or fails, instead of "Connected". Only what
  is shown changed; sending works as before.
- **A typed code block survives a phone keyboard.** A fence (three backticks on a line of their own) is still a
  fence when a non-breaking space sits beside the marks or the lines end with `\r\n`.
- **Trying it alone.** The install guide and README say how to allow a second name from the same computer
  (`ONE_USER_PER_IP=off`) for someone testing with two browsers.
- **The repository is ready to be public.** `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, issue and pull
  request templates, a README for someone who has never seen the project, current screenshots (taken by
  `e2e/readme-shots.mjs`), and the old plans, reports and test drivers moved to `docs/history/`.

## 0.10.3

Built on 0.10.2. It changes who can join a room and where the admin lives, so read the points on names,
the main page, and one device per user before upgrading (the last is on by default). No change to the signaling protocol (still version 3), the stored data (still schema 6) or
the dependencies, so going back to 0.10.2 needs only the older bundle. Still not run in the planned session on
several real devices: see `docs/RELEASE_READINESS.md`.

- **A name belongs to one person in a room.** Joining under the name of someone who is in the room, from
  another browser profile, is refused ("Someone in that room already uses that name"), where it used to
  push the other person out. The same browser profile still takes its own seat over.
- **The main page only joins.** There is no Create a room and no Admin on it any more (nor an Admin entry in
  Settings). The admin has a page of their own at `/admin`, where rooms are made; a refresh stays there and
  stays signed in, instead of going back to the main page. Open `https://<address>:8443/admin` to set up a
  new server.
- **The main page tells people how to trust the certificate.** A collapsed "Install the certificate" section
  has a download (`/lanchat.crt`, the public certificate only) and steps for Mac, Windows, iPhone and iPad,
  Android and Firefox, so the "Not secure" warning can be removed from the page that shows it.
- The README now lists the requirements and the login addresses for people and for the admin.
- The server no longer warns that the certificate "does not name 169.254.x.x": those self-assigned addresses
  are not a way in for other devices. Its start-up hint now points at `/admin`.
- **One device, one user.** A second person joining a room from an address that is already in it, under another
  name and browser profile, is refused with "This computer or phone is already in this room under another
  name". The same browser profile or the same name still takes its seat over, so renaming yourself and
  reloading work as before. On by default; `ONE_USER_PER_IP=off` allows several people from one address
  (a shared computer, testing). The signaling protocol stays version 3; the new `address-in-use` join error is
  listed in `docs/protocol-events.md`.

## 0.10.2

Built on 0.10.1, with one fix to the certificate script. No change to the app, the server, the protocol, the
stored data or the dependencies, so upgrading and going back need only the other bundle. Still not run in the
planned session on several real devices: see `docs/RELEASE_READINESS.md`.

- The certificate script no longer replaces a certificate you supplied yourself. Up to 0.10.1 the installed
  service overwrote it at its next start, with no copy kept.
  If you use your own certificate and ran 0.10.1 or earlier as a service, check that it is still the one you
  put there; this release leaves it alone (`docs/SERVER_OPERATIONS.md`, "A certificate of your own").
- On a Mac whose only `openssl` is the system's, the server certificate is no longer renewed at every start.
- For people working on the code, not in the bundle: `pnpm pilot:android` runs the pilot script's steps with
  a real Android phone on USB (`docs/PILOT_SCRIPT.md`).

## 0.10.1

Built on 0.10.0: fixes found on a phone and in a simulator, a diagnostics file, and new operator pages. No
change to the protocol, the stored data or the dependencies, so upgrading and going back need only the other
bundle. Released without the planned session on several real devices (a real iPhone, a second computer,
several together on one Wi-Fi): see `docs/RELEASE_READINESS.md`.

- A long chat opens fast: the newest 200 messages are shown, earlier ones load as you scroll up.
- A link between two people that never opens is started again after 30 seconds.
- A group file you have received stays received when its sender disconnects.
- The "keep a copy" notice is readable on a phone.
- Measured: 90 copies of the app fully linked, and one device linked to 99, including a Pixel 3 phone.
  100 real devices have not been tried (`docs/MEASUREMENTS.md`).
- On a phone, typing no longer zooms the page, Send keeps the keyboard open, and the header and dialogs
  stay on screen above it.
- A phone held sideways, or a narrow window, shows one pane. The list sits beside the chat from 1024 px.
- Messages that arrive after you go back to the chat list are counted as unread.
- Times in the selected chat are easier to read.
- On Android, picking a file no longer ends in "this room was opened in another tab" or "nobody is
  connected". A link that works is kept for 45 seconds while the server cannot see the other person, and a
  chosen file waits up to 10 seconds for the links to come back.
- A message sent to someone whose phone has gone to sleep waits for them instead of showing "Not
  delivered".
- A phone held sideways with the keyboard up shows the whole message box.
- **Save diagnostics** (in Settings, and on the join screen when joining fails) saves a small file about
  connections and errors to send to whoever runs the server. It holds no message text, names, room codes
  or addresses, and the app sends it nowhere.
- New pages: install (`docs/INSTALL.md`), troubleshooting (`docs/TROUBLESHOOTING.md`) and a 30-minute pilot
  script (`docs/PILOT_SCRIPT.md`). The package now comes with `SHA256SUMS`.

## 0.10.0

Built on 0.9.0. Rooms and groups take many more people, groups no longer depend
on whoever made them, and the app copes with a lost network. No new dependencies.

### Before you upgrade

- The signaling protocol is now version 3: tabs left open on the old version are
  told to reload.
- Run the server on a computer that stays on. People already connected keep
  chatting if it stops, but nobody can join or reload until it is back.
- The browser database is unchanged (version 6).

### New

- **Rooms hold up to 100 people** and groups up to 100. Nothing in the app
  shows a number: the 101st is refused with a plain message. One other person
  is enough for a group.
- **Groups have no host.** Everyone sends to everyone. The group carries on when
  the person who made it is away or leaves, a message for someone away waits and
  goes out when they are back, and a person coming back is brought up to date by
  anyone who has what they missed (latest 500 messages; files are not re-sent).
- **Group picture and description**, from **Group info**. Anyone can change the
  name, picture or description; the latest change is kept and shown in the chat.
- **Messages of any length**, in groups and in direct chats (sent in pieces).
- **Group files** go straight from the sender to each member who accepts, three at
  a time.
- **Picking people for a group** has Select all and a search box.

### Changed

- When the connection to the server is lost the app says that people already
  connected can keep chatting, keeps trying for as long as it takes, and tries
  at once when the network or the tab returns. There is no "try again" wall.
- Removing a group's chat now leaves the group and tells the others.
- Leaving a room no longer ends the groups you made.

### Fixed

- Pasting a very long text (tens of thousands of characters) as text froze the message box for
  many seconds; it now takes about a second or two.
- A person briefly dropped from the server's list no longer loses a working
  chat link.

### Rolling back

See `docs/OPERATOR_RUNBOOK.md` §5.

## 0.9.0

Built on 0.8.0. Adds an admin who runs the rooms, your own name and logo, a
file size limit and many more stickers. No new dependencies.
`docs/USER_GUIDE.md` explains how to use everything here.

### Before you upgrade

- **Only the admin makes rooms now.** Straight after the first start, open the
  app on the server computer, press **Admin** and choose a 6-digit passcode.
- **Rooms from 0.8 are not carried over** (they were never saved). Add each one
  again with the code people already use, and their recent rooms keep working.
- **A forgotten passcode cannot be recovered:** the server has to be reset
  (`node server.mjs admin reset`), which erases rooms and settings.
- The server now writes a `data/` folder. Keep it with your certificates.
- The signaling protocol is version 2: tabs left open on the old version are
  told to reload.

### New

- **Admin sign-in** with a 6-digit passcode, with waits after wrong tries.
- **Rooms** are made, renamed, listed, locked, given a passcode and deleted
  from the Admin screen, and stay until deleted.
- **Your name and logo** on the sign-in screen, sidebar, tab and invite screen.
- **File size limit:** 10, 25, 100, 500 MiB, 2 GiB or none. The smaller of this
  and the device's own limit applies.
- **Stickers:** 24 faces, 24 notes, a work pack of 12, and **Write** to make a
  note with your own words.

### Changed

- Room controls (lock, passcode, remove, announcement, delete) belong to the
  signed-in admin and no longer pass to another member.
- People who are not the admin see **Join** only.

### Fixed

- The cursor stays after an emoji picked from the picker.
- An export, or a move to another device, could carry the words of a
  disappearing message in the chat's preview line.

## 0.8.0

Built on 0.7.0. Adds developer tools, formatted messages and file sharing to
several people. No new dependencies. Restart the server after updating:
deleting a room and the list of past members need the new server.
`docs/USER_GUIDE.md` explains how to use everything here.

### New

- **Code blocks:** each has **Copy** and a **Wrap** switch. Typing ``` or
  `backticks` makes code, in old messages too.
- **Syntax highlighting:** in code blocks and text files, in black and white,
  loaded only when code is on screen.
- **Explain:** ask a model on your device about a code block or an error. It
  is offered only when AI assist is set up with a local model, and never sends
  text to a cloud model.
- **Developer tools:** format JSON, decode a JWT, Base64 and URL encode or
  decode, and convert times, all on your device.
- **Message search:** the Chats search box also finds words in messages and
  opens the chat at that message.
- **Text file preview:** text, code, log and diff files open in the app with
  line numbers, up to 1 MiB.
- **Long pastes:** a paste over 60 lines or 4 KiB can be sent as a file.
- **Formatted messages:** a formatting bar above the message box with bold,
  italic, underline, strikethrough, heading, lists, quote, code, alignment and
  links. Receivers clean the formatting before showing it. Older copies of the
  app show the same words as plain text.
- **Delete room:** the room owner can end a room for everyone. Its code stops
  working until the server restarts, which forgets every room anyway. Chats and
  files stay on each person's device.
- **File sharing:** send several files to several people from People, a chat, a
  drop or a paste. Each person accepts the whole list once, within 5 minutes.
  Large files are streamed to disk. Phones take up to 100 MiB per file and
  groups 25 MiB; between computers there is no set limit.
- **Files list:** everything sent and received, with Save and Remove.
- **People:** you are listed too, and people who joined stay listed while they
  are offline.
- **Look and feel:** a black and white design that loads faster, a menu that
  folds away, recent rooms, an emoji picker, status dots, 12-hour times and
  clearer dates.

### Changed

- The start screen offers **Create a room** beside **Join a room**.

### Fixed

- Refreshing the page keeps you in the room.
- The person who created a room stays its owner.
- Hostile Markdown files no longer log content security policy violations.
- **Improve my draft** no longer comes back empty with a thinking model in
  Ollama. The model is asked not to think, so it also answers much faster.

### Not verified yet

- Safari, Firefox, real phones and two separate computers. The browser checks
  ran in a Chromium browser on one computer.

## 0.7.0

Built on 0.6.0. Adds bring-your-own-model AI assist, first slice: "Improve my
draft". Off unless the operator sets `AI_ORIGINS`. See `docs/history/ROADMAP_0.7.md`
for scope and design, `docs/RELEASE_READINESS.md` for the authorization
checklist. Each phase landed as its own commit on `feature/0.7`. No
storage-schema, protocol or dependency change.

### New

- **Operator gate (0.7 phase A):** `AI_ORIGINS` (default empty = off) lists the
  model origins pages may call; the page's content security policy gains them
  in `connect-src` and nothing else changes. Bad entries stop the server with
  a message. `/health` reports `aiOrigins`.
- **Settings and provider client (0.7 phase B):** Ollama and OpenAI-style
  providers, model list, streaming, cancel, timeouts, size caps, plain error
  messages, and a key that never appears in an error.
- **Screens (0.7 phase C):** Settings → AI assist and an Improve my draft
  panel in the composer, with a Local or Cloud badge, a once-per-host notice
  before a cloud call, and a result that only fills the message box.
- **Verification (0.7 phase D):** run against a real local Ollama from the
  HTTPS page; Test connection can now be pressed before choosing a model, so
  the list of models can be discovered.

### Fixed

- A draft typed just before leaving a chat (for example to open Settings) was
  lost; it is now saved when the chat is left.

### Not verified yet

- A cloud provider with a real key. **Treat cloud models as untested:** the
  OpenAI-style client has run against a stub server only.
- Safari, Firefox, the Pixel and streaming through `fetch` on a phone.

## 0.6.0

Built on 0.5.0. Adds nearby rooms: a person who lands on the app with no
room code can see the rooms on this server that their owners listed, and ask
to join one. See `docs/history/ROADMAP_0.6.md` for the agreed scope,
`docs/RELEASE_READINESS.md` for the authorization checklist and
`docs/OPERATOR_RUNBOOK.md` for installation. Each phase landed as its own
commit on `feature/0.6`.

### New

- **Nearby rooms, server side (0.6 phase A):** an owner can name a room and
  list it to everyone on this server ("Visible on this network", off by
  default). A new `discover` request returns the live list: name, member
  count and whether the room is open, full or closed, never the room code or
  a member's nick. `ROOM_DISCOVERY=off` turns it off. The app screens for it
  come in later phases, so nothing changes for people yet. Protocol stays v1:
  older clients ignore the new frames.
- **Join requests, server side (0.6 phase B):** someone who has not joined
  can ask a listed room to let them in, using the list's id (never the room
  code). Any member can approve or deny, the first answer wins, and everyone
  in the room sees who decided. Approval gives a single-use token, valid for
  a minute and tied to that person, that stands in for the passcode. Limits:
  2 minutes to answer, 5 open requests per room, 3 requests per address per
  minute, and 5 minutes before a denied person can ask again. Locked and
  full rooms take no requests.
- **Listing controls for owners (0.6 phase C):** in People, the owner of a
  room sees "Visible on this network" (off by default) and, once it is on, a
  room name field (blank goes back to "<your name>'s room"). Everyone in the
  room sees a "Listed" badge next to the code, and the footer no longer says
  "Nothing scans your network" while the room is listed. The controls are
  hidden when the operator has `ROOM_DISCOVERY=off` or the server is older.
  The app also gained the client side of the list and of join requests
  (validated frames, a separate connection for browsing, approval tokens on
  join); the screens that use them come in phase D.
- **Nearby rooms and ask-to-join (0.6 phase D):** the landing screen shows a
  "Nearby rooms" list: each listed room by name and head count (open, full
  or closed), updated live. With a name entered, "Ask to join" sends the
  request; everyone in the room sees "<name> wants to join this room" with
  Decline and Let in, and anyone can answer. The first answer wins, the others'
  prompts close, and everyone is told who decided. An approved person joins at
  once without typing a code or passcode; a declined person is told and has
  to wait a few minutes before asking that room again. People can withdraw a
  request. Nobody can ask to join under a name someone in the room already
  uses (that would take over the member's seat), and a removed person cannot
  ask back in. The section is hidden when the operator has `ROOM_DISCOVERY=off`
  or the server is older. The room list and requests need no new permissions
  and no change to chats, files or storage.
- **Emoji picker** (chat): the picker now docks under the message box
  instead of floating over the chat, and the chat moves up to make room. It
  has a category strip that jumps to a section and follows the scroll, a
  "Frequently used" row (ranked by how often you pick, shown from the next
  time the picker opens), and skin tones for hands and people: press and
  hold, right click, or the Menu key on an emoji. The tone you choose for an
  emoji is kept on this browser. On a phone the keyboard stays closed until
  you tap the search box, and tapping the message box swaps the picker for
  the keyboard. Motion is plain CSS and respects reduced motion. No
  protocol, storage-schema or dependency change: preferences live in
  localStorage next to the recent list.

### Changed

- The footer in People no longer says "Nothing scans your network" while the
  room is listed.
- The server makes no new outside requests. Nearby rooms are answered from
  the server's own memory; a browser cannot scan a network, so "scan" means
  asking this server for its list.

### Upgrade notes

- No storage-schema change (IndexedDB stays at v6) and no new dependency.
  Rolling back to 0.5.0 loses nothing.
- Signaling and payload protocols are still v1; the new messages are
  additive. An older client ignores the new frames and room-state fields. A
  0.6.0 client on a 0.5.0 server gets `bad-frame` for `discover`, treats it
  as "unavailable" and hides the list and the controls. Reload every open tab
  after upgrading so each tab runs the same bundle.
- Nothing is listed by default: owners opt each room in. Operators can turn
  the whole feature off with `ROOM_DISCOVERY=off` (`/health` reports it as
  `roomDiscovery`).

### Known issues and limits

- Checked with the automated suite (402 tests) and in headless Chromium on
  the Mac with up to eight browser profiles on the real server (phase C 29
  checks, phase D 35, phase E 23, plus the earlier suites again). Not run on
  the Mac + Pixel pair, Safari or Firefox.
- A listed room's name and head count are visible to anyone who can reach
  the server, and any member can let a person in, so a listed room is only as
  private as its least careful member. The owner can remove someone later.
  The name a requester gives is self-asserted.
- The 2-minute answer window and the 5-minute cooldown after a decline are
  fixed values chosen without pilot data; they can be tuned later.
- An open landing page holds one extra connection, which counts toward the
  16 connections the server allows per address.
- Room state, listings and requests live in server memory and end with a
  restart.

## 0.5.0

Built on 0.4.0. See `docs/RELEASE_READINESS.md` for the authorization
checklist, `docs/OPERATOR_RUNBOOK.md` for installation and
`docs/history/ROADMAP_0.5.md` for the agreed scope. Each feature landed as its own
commit on `feature/0.5`.

### New

- **QR join** (`bcd2b9a`): the invite dialog shows a QR code for
  `/?room=CODE`, which opens the app with the code filled in. A localhost
  page uses this computer's LAN address. A second QR code downloads the
  server certificate (`/lanchat.crt`), with Android and iPhone setup steps.
- **Room controls** (`796f8ac`): the room creator is the owner. Ownership
  passes to the longest-present member 30 s after the owner leaves. The
  owner can lock the room, set a passcode (hashed, with an attempt limit),
  remove a member and pin an announcement. Room state is held in server
  memory only.
- **Offline delivery** (`5df3b39`): direct text to someone offline waits on
  the sender's device ("queued"). It survives a reload and goes out in order
  when both are next online in any room. Waiting messages can be cancelled.
  At most 100 per chat. Groups and files still need the other side online.
- **Emoji and stickers** (`546f5b2`): an emoji picker with search and
  recents, two built-in sticker packs, and custom stickers made from a
  photo. Messages of 1–3 emoji show large.
- **Previews** (`9cfff0d`): pictures, video and audio show inline. PDFs open
  in a bundled pdf.js viewer, and Markdown renders as sanitized HTML that
  never loads remote content. Everything can still be downloaded, and the
  25 MiB cap is unchanged.
- **Link preview cards** (`a974e2b`): the first link in a message gets a
  card. When the server can reach the internet, it fetches the title,
  description and picture for the sender. Without internet, or with
  `LINK_PREVIEWS=off`, the card shows the site and link. Receivers never
  fetch anything.
- **Disappearing messages** (`9a61d38`): direct chats can be set to off,
  5 minutes, 1 hour, 24 hours or 7 days. Both people see a notice when the
  setting changes. Messages and files are deleted that long after delivery
  on both devices, and they are never exported or moved.
- **History move** (`63b4a56`): Settings → Move to another device shows a
  QR code. The new device opens it, joins the room and receives the chats,
  profile and custom stickers straight from the old device. The code works
  once, for 10 minutes. Settings → Import history merges an export file
  instead, skipping anything already there. A browser with no chats takes
  over the moved profile. File bytes are not moved.

### Changed

- Exports now include the profile, and the all-chats export also includes
  custom stickers, so an export can be imported on another browser.
- When the same profile joins a room elsewhere, the old session now says
  "another tab or on another device" (it used to say only "another tab").
- The server makes one kind of outside request: link previews. It refuses
  private and local addresses, uses only ports 80 and 443, and limits size,
  time and rate. `LINK_PREVIEWS=off` turns it off, and `/health` reports
  the setting.

### Upgrade notes

- IndexedDB schema is now v6: v5 added the sticker store, and v6 added the
  expiry indexes. Upgrades from v1–v5 are additive. A 0.4.0 bundle (v4)
  cannot open a v6 database, so roll back only with a copied profile (see
  `OPERATOR_RUNBOOK.md` §5).
- Signaling and payload protocols are still v1. Reload every open tab after
  upgrading, so that each tab runs the same bundle. A 0.4.0 tab ignores the
  new fields and frames. For example, it would keep a disappearing message
  instead of deleting it.
- Export all chats before upgrading a pilot profile. A 0.5.0 browser can
  import a 0.4.0 export file.

### Known issues and limits

- The 0.5 features were checked with the automated suite (296 tests) and in
  headless Chromium on the Mac, two to four browser profiles at a time.
  They have not been run on the Pixel or other physical devices.
- Offline delivery covers direct text only. Both people must be online in a
  room at the same time for it to arrive. There is no background delivery,
  push notification or server-side store.
- A history move copies chats; it does not sync them. Use one device at a
  time.
- Disappearing messages are deleted by each device on its own clock; a
  modified app could keep them.
- Link preview content is whatever the site served to the server. The card
  always shows the link's real host name first.
- Room controls end with the room or a server restart, and removal bars a
  browser profile, not a person.
- The 0.4.0 limits below still apply, except "No offline delivery".

## 0.4.0

Pilot candidate. See `docs/RELEASE_READINESS.md` for the authorization
checklist and `docs/OPERATOR_RUNBOOK.md` for installation.

The version is still 0.4.0. The first pilot candidate was `e8dc8a3`
(2026-12-04). The changes listed under "Changes since the first pilot
candidate" landed after it. They pass the automated suite and CI, but the
device acceptance runs have not been repeated on them.

### Included

- Room-code join with versioned signaling, duplicate-tab takeover by
  persistent profile id, bounded reconnect and explicit room-lost UX.
- Durable direct chat: IndexedDB history, delivery states, retry/dedupe,
  unread counts, drafts, ephemeral typing, light/dark/system themes,
  per-chat/all JSON export and clear-history controls.
- Direct and group file transfer: consent before bytes, 25 MiB cap, 16 KiB
  chunks, bounded backpressure, SHA-256 integrity, quota-safe completion and
  retry-from-zero.
- Creator-hosted groups of 3–5 with immutable membership, host relay
  sequencing, per-recipient delivery and file consent, host-end/unavailable
  lifecycle.
- Room-scoped photo statuses: JPEG/PNG input, local compression to ≤1 MiB,
  optional 120-character caption, 24-hour expiry, late-join requests while
  the author is online, keyboard/touch viewer.
- Single-origin production bundle with `/health`, versioned `BUILD.json`,
  dependency license inventory and operator/rollback runbook.

### Changes since the first pilot candidate

Fixes that affect pilot users:

- Direct (1:1) file offers reach the receiver again. Since the phase 4
  groups change, the direct file manager had not been receiving frames
  (`68fcd05`).
- A member-authored group file now reaches members who accept a few
  seconds late. The author waits for every answer or for the offer window
  to close, and the host pauses and resumes the author with a new
  `group-file-flow` frame. Only a recipient that keeps the author paused
  for 10 s fails, as "slow recipient" (`80ce12e`).
- The host's own copy of a relayed group file now counts toward "N/N
  recipients complete" (`79516e0`).
- A failed peer connection is torn down and rebuilt with backoff (1 s to
  15 s) while the peer stays in the room (`f349fb5`).
- The join form defaults to the page's own origin, so a server on a custom
  `PORT` works. It no longer shows "Connecting…" before a join or after
  Leave (`f349fb5`).
- The false "dropped frame for another conversation" notice on every join
  is gone (`f349fb5`).

Performance:

- File sends are paced at 24 MiB/s, and progress updates are limited to
  one every 100 ms. This removes 2–4 s stalls and most IndexedDB reads
  during a transfer. A 20 MiB direct transfer takes about 1.3 s
  (`72b7874`).

Server:

- Hardening: a 64 KiB signaling frame cap (close code 1009) and at most 16
  open signaling sockets per IP (HTTP 429 beyond that). Static responses
  carry Content-Security-Policy, `Referrer-Policy: no-referrer` and
  `X-Frame-Options: DENY`. The pre-paint theme script is allowed by its
  SHA-256 hash, not `'unsafe-inline'` (`f2d088a`).
- The 1009 close now reaches the client instead of a bare 1006 (`faa71df`).
- The frame throttle counts violating 10 s windows, as documented, instead
  of single frames. One burst gets one `throttled` warning and the socket
  stays open. The fifth violating window closes the socket with 1008
  (`4a68574`).

Interface and project:

- Black/white redesign with coloured accents. Incoming files show an offer
  card instead of a modal, and "New code" generates a room code
  (`68fcd05`).
- MIT license, included in the bundle (`39e179f`). CI runs the test suite,
  typecheck, svelte-check, build, audits and packaging on every push to
  main (`afdf94c`, `c8e8b45`).

### Upgrade notes

- IndexedDB schema is v4. Upgrades from v1/v2/v3 are additive. Do not
  downgrade to a build that cannot read v4.
- Keep the app origin (scheme, hostname, port) stable. Changing it makes
  existing local history unreachable.
- Rooms are in-memory and are lost on server restart. Clients reconnect for
  up to 30 seconds, then offer manual retry.
- Export all chats before upgrading a pilot profile.
- Reload every open tab after upgrading the server, so that each tab runs
  the app from the same bundle. With mixed versions, group-file relays lose
  the new flow control, and a slow member can fail as before.

### Known issues and limits

- Storage is best-effort on the qualified devices; eviction is possible.
- No offline delivery, read receipts, host migration, background delivery
  guarantee, or authenticated identity.
- Group host must stay connected and can read group content.
- Status expiry is a local retention rule; saved copies cannot be revoked.
- More than 16 open tabs from one IP address are refused until one closes.
- Edge, Firefox and Safari are unverified. Five-peer tests used the Mac,
  Pixel 3 and headless Chrome profiles rather than five physical devices.
- The Pixel WebView became unresponsive under repeated CDP automation; the
  30-minute soak uses the Mac and four headless Chrome profiles.
- The redesign, the group-file flow control and the late-accept fix were
  checked in headless Chromium on the Mac only, not on the Pixel.
