# LAN Chat

[![Latest release](https://img.shields.io/github/v/release/vignarajj/lanchat?label=release)](https://github.com/vignarajj/lanchat/releases/latest)
[![CI](https://github.com/vignarajj/lanchat/actions/workflows/ci.yml/badge.svg)](https://github.com/vignarajj/lanchat/actions/workflows/ci.yml)
[![MIT licence](https://img.shields.io/github/license/vignarajj/lanchat)](LICENSE)
![Node 26 or newer](https://img.shields.io/badge/node-%E2%89%A5%2026-339933)
![macOS and Linux](https://img.shields.io/badge/server-macOS%20%7C%20Linux-lightgrey)

**Chat and share files on trusted Wi-Fi. One small server, no accounts or cloud service required.**

![A twenty second demo: a group's creator closes her laptop, the others keep chatting, and she catches up when she returns](docs/media/demo.gif)

[Quick start](#quick-start) · [How it works](#how-it-works) · [A look at it](#a-look-at-it) · [How far to trust it](#how-far-to-trust-it) · [User guide](docs/USER_GUIDE.md) · [Contributing](CONTRIBUTING.md)

LAN Chat is for a home, a classroom, a workshop or an office where everyone is on the same network and nobody
wants their messages on someone else's computer. Run the server on one computer, make a room, and everyone else
opens a web address. The room limit is 100 people. A full room on real devices remains untested. There are direct messages, groups that keep working when the
person who made them leaves, files, 24-hour photo statuses, formatted messages with code blocks, two-player
games, group polls, replies and reactions, and private notes. History stays
in each person's own browser.

**It is for you if** everyone can reach one computer on the same network, you trust the people in your rooms, and you
want chat and file sharing that stays in the room. **It is not for you if** you need chat across the internet,
end-to-end proof of who wrote what, or phone notifications while the browser is closed.

## Quick start

You need one computer that stays on (macOS or Linux) with [Node.js](https://nodejs.org) 26 or newer (`node -v`) and
`bash`, `openssl` and `curl`, which macOS and most Linux systems already have.

```sh
npx lanchat-wifi
```

That starts the server and makes its certificates in `~/.lanchat`. Open `https://localhost:8443/admin` on that computer,
choose a passcode and make a room. The admin screen lists the addresses to give people, each with a Copy button and a
QR code. Stop the server with Ctrl+C.

**To keep it running** (it then starts when you log in and comes back by itself if it stops), install it once and let it
look after itself:

```sh
npm install -g lanchat-wifi
lanchat service install
```

<details>
<summary><strong>On every other device, once: install the certificate</strong></summary>

Browsers only allow the features a chat needs on secure (HTTPS) pages. The server makes its own small certificate
authority; each device installs it once (it does not need to again when the certificate renews).

1. On the device, open `https://<the server's address>:8443/` (the browser warns "Not secure": that is expected until the next step).
2. Open **Install the certificate** on that page and follow the steps for your device: Mac, Windows, iPhone and iPad,
   Android or Firefox. The download is `https://<address>:8443/lanchat.crt`.
3. Open the address again and join with a name and the room code. The browser no longer warns.

</details>

<details>
<summary><strong>Trying it alone, with two browsers on one computer</strong></summary>

The server allows one name per device by default, so a second name from the same computer is refused. Start it with
the check off:

```sh
ONE_USER_PER_IP=off npx lanchat-wifi
```

</details>

<details>
<summary><strong>Other ways: a release file, or the source</strong></summary>

From a release file on the [releases page](https://github.com/vignarajj/lanchat/releases) (check it first with
`shasum -a 256 -c SHA256SUMS`):

```sh
tar -xzf lanchat-<version>.tar.gz && cd lanchat-<version>
bash scripts/service.sh install      # makes the certificates, starts the server, keeps it running
```

From the source, see [Building from source and developing](#building-from-source-and-developing).

</details>

<details>
<summary><strong>Where things are, and settings</strong></summary>

`lanchat where` shows the folders. Your data and certificates are in `~/.lanchat` (set `LANCHAT_HOME` for another
folder, or `DATA_DIR` and `CERT_DIR` separately), so upgrading the program never touches them. Other settings are
environment variables: `PORT`, `ONE_USER_PER_IP`, `LINK_PREVIEWS`, `ROOM_DISCOVERY`, `AI_ORIGINS`.
`lanchat admin status` and `lanchat admin set-passcode` manage the admin passcode from the terminal.
The full steps and the things to check are in [docs/INSTALL.md](docs/INSTALL.md); if something does not work, see
[docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

</details>

## How it works

<p align="center">
  <img src="docs/media/how-it-works.svg" alt="Animated: the server introduces three browsers to each other; then messages go straight from device to device; if the server stops, the people already connected keep chatting" width="760">
</p>

The server manages rooms and introduces browsers. Messages and files travel **device to device** over WebRTC.
Connected people can keep chatting if the server stops. Optional link previews share the requested URL with the server
and website. Optional AI tools send selected content to the configured model.
There is no cloud, no STUN or TURN server and no account: you join with a name and a room code, and the admin makes
the rooms with one 6-digit passcode. Groups have no host, so they carry on when the person who made them is away,
and a returning member is brought up to date by the others.

## How far to trust it

The [launch checklist](docs/LAUNCH_CHECKLIST.md) covers the unreleased changes. The evidence below is historical.

**Version 0.13.0 works in everything that was tried, but it is not proven ready for production.**
The planned test on several real devices was not completed. In short:

- **Tried:** 842 automated tests; 26 browser checks (the real app and server, headless Chrome, several people at a
  time); a Mac, a Pixel 3 (Android 15) and an iPhone XR (iOS 18, the first eight pilot steps); the server being killed
  three times while people chat; a 500 MB file; ten people for 32 minutes; ninety people linked on one Mac.
- **Not tried:** a second physical computer, joining by QR code, a photo picked on a phone, Firefox, desktop Safari, an
  iPad, a screen reader, a real 100-person room, a server computer rebooting.
- **Known and accepted:** a member of a room can write a message in another member's name; the network must be one
  you trust. See [SECURITY.md](SECURITY.md).

The evidence, what failed and was fixed, and what is still open are in
[docs/RELEASE_READINESS.md](docs/RELEASE_READINESS.md). Reports from your devices are the most useful
contribution: see [CONTRIBUTING.md](CONTRIBUTING.md).

- [Install it](docs/INSTALL.md), [user guide](docs/USER_GUIDE.md), [fix problems](docs/TROUBLESHOOTING.md)
- [Run the 30-minute pilot](docs/PILOT_SCRIPT.md) on your own devices
- [Release notes](RELEASE_NOTES.md): every version, newest first

## Requirements

**The server computer** (runs `pnpm start`, or `node server.mjs` from a release bundle)

- macOS or Linux. macOS is the one tried by hand; Linux only in CI.
- Node.js 26 or newer, plus `bash`, `openssl` and `curl`. pnpm 12.21 is needed only to build from source.
- It stays on and awake, on the same network as everyone, with a fixed address (reserve one in the router):
  browsers keep each person's chats per address, and the certificate names that address. If it changes anyway,
  the service renews the certificate by itself within a day and the admin screen shows the new address
  ([details](docs/SERVER_OPERATIONS.md)).
- Port 8443 (HTTPS and WSS) open in its firewall. Do not expose it to the internet.

**Everyone else** needs only a browser, and nothing installed beyond the certificate below.

- HTTPS is required on every device (the app needs a secure context).
- Tried: Chrome 159 on macOS and on Android 15 (a Pixel 3), Edge 159, and Safari on iPhone (iOS 18: the simulator,
  and a hand join on a real iPhone XR). Not tried: Firefox, desktop Safari, iPad.

**The network**

- Everyone on one LAN. Chats and files go straight from device to device (WebRTC), with no cloud and no
  STUN or TURN, so guest networks, "client isolation" and VPNs that block device-to-device traffic stop it
  working.
- A certificate installed **once per device**. The server makes its own local authority (`pnpm gen:certs`); the
  main page has a collapsed "Install the certificate" section with a download (`/lanchat.crt`) and steps for
  Mac, Windows, iPhone/iPad and Android. Until then the browser shows "Not secure".

New to the app? See the [user guide](docs/USER_GUIDE.md): finding a room,
joining and chatting, with screenshots.

## A look at it

Made-up people and messages, taken from the current build. Click a picture for the full size.

<table>
  <tr>
    <td width="50%"><a href="docs/screenshots/chat-desktop.png"><img src="docs/screenshots/chat-desktop.png" alt="A chat with a code block that has Wrap and Copy buttons"></a><br><sub><b>A direct chat</b> with a code block that has Wrap, Copy and Explain.</sub></td>
    <td width="50%"><a href="docs/screenshots/group-desktop-dark.png"><img src="docs/screenshots/group-desktop-dark.png" alt="A group of three people in the dark theme"></a><br><sub><b>A group</b> of three, in the dark theme. Nobody hosts it.</sub></td>
  </tr>
  <tr>
    <td width="50%"><a href="docs/screenshots/people-desktop.png"><img src="docs/screenshots/people-desktop.png" alt="The People screen: everyone connected, the room code, and the admin's room controls"></a><br><sub><b>People:</b> who is connected to whom, the room code and the admin's controls.</sub></td>
    <td width="50%"><a href="docs/screenshots/admin-desktop.png"><img src="docs/screenshots/admin-desktop.png" alt="The admin's screen: where people join, with the certificate's verdict for each address, and the rooms"></a><br><sub><b>The admin's screen:</b> where people join, whether the certificate covers each address, and the rooms.</sub></td>
  </tr>
</table>

On a phone: the start screen, its certificate help opened, and a group in the dark theme.

<p>
  <img src="docs/screenshots/join-phone.png" alt="The start screen on a phone: a name, a room code and Join room, with nothing else to choose" width="200">&nbsp;&nbsp;<img src="docs/screenshots/join-phone-certificate.png" alt="The same screen with the certificate help open: a download button and steps for Mac, Windows, iPhone and Android" width="200">&nbsp;&nbsp;<img src="docs/screenshots/group-phone-dark.png" alt="A group on a phone, in the dark theme" width="200">
</p>

<details>
<summary><strong>More pictures</strong></summary>

<img src="docs/media/groups.png" alt="Groups: the creator goes away, the others carry on, and she catches up when she comes back">

</details>

## What's new

The newest first; every version is in [RELEASE_NOTES.md](RELEASE_NOTES.md).

- **0.13.0:** reply to a message with a quote, react with an emoji, search your notes, and roll a die or toss a
  coin in a chat.
- **0.12.0:** play tic-tac-toe or connect four in a chat, ask a group with a poll, keep your own text, code and
  JSON in **Notes**, and pin chats to the top. Games and polls go browser to browser like messages.
- **0.11.3 (21 Dec 2026):** install with npm: `npx lanchat-wifi` to try it, `npm install -g lanchat-wifi` and
  `lanchat service install` to keep it running, with data and certificates in `~/.lanchat`. The README has a demo,
  an animated picture of how it works and a clickable gallery. Nothing else changed. (0.11.1 and 0.11.2 carried the same, but
  npm refused their package names, so they were never published there.)
- **0.11.0 (19 Dec 2026):** the admin screen shows where people join: this computer's addresses, whether the
  certificate names each, Copy and a QR code. The service checks its certificate every day and renews it by
  itself, so a changed address no longer leaves people with a warning. A link that stops answering says so, and
  the repository now has contributing, security and conduct files.
- **0.10.3 (18 Dec 2026):** a name belongs to one person in a room, and one device is one user (a second name from
  the same address is refused). The main page only joins, with a collapsed "install the certificate" section
  and download; the admin has a page of their own at `/admin`, which a refresh keeps. See "Logging in" below.
- **0.10.2 (18 Dec 2026):** the certificate script no longer replaces a certificate you supplied yourself (the
  installed service used to overwrite it at each start), and renews less often on a Mac that has only the
  system `openssl`.
- **0.10.1 (17 Dec 2026):** fixes found on a real phone: typing no longer zooms the page, Send keeps the
  keyboard open, a sideways phone shows one pane, and picking a file on Android works. Long chats open fast.
  **Save diagnostics** makes a small file to send when something goes wrong. New one-page
  [install](docs/INSTALL.md), [troubleshooting](docs/TROUBLESHOOTING.md) and [pilot](docs/PILOT_SCRIPT.md) guides.
  `pnpm pilot:android` runs the pilot steps with a real Android phone on USB.
- **0.10.0 (14 Dec 2026):** rooms and groups of up to 100 people. Groups have no host: they carry on when the
  person who made them is away, and a returning member is brought up to date by the others. The app keeps
  reconnecting for as long as it takes, and says that people already connected can keep chatting.
- Earlier: an admin who runs the rooms, your own name and logo, developer tools, formatted messages, file
  sharing, nearby rooms and optional AI assist.

## Logging in

There are no accounts. People log in with a name and a room code; the admin logs in with one 6-digit passcode.

**People**

| What | Where |
| --- | --- |
| The page | `https://<address>:8443/`: a name and a room code (and the room's passcode, if the admin set one), then **Join room**. The invite link `https://<address>:8443/?room=CODE`, which the QR code carries, fills the code in. The page has no Create or Admin button |
| The call it makes | It opens `wss://<address>:8443/` and sends one frame, `{"type":"join","room":"CODE","nick":"Ana","pv":3,"pid":"<browser profile id>","passcode":"…"}`. The server answers `joined`, or `error` with a code: `no-room`, `passcode-required`, `passcode-wrong`, `room-locked`, `room-full`, `removed`, `nick-taken`, `address-in-use`. Every frame is in [docs/protocol-events.md](docs/protocol-events.md) |
| The rules | A name belongs to one person in a room: the same name from another browser profile is refused (`nick-taken`). The same browser profile takes its own seat over, with the same name or a new one. One device is one user: a second name from an address that is already in the room is refused (`address-in-use`); `ONE_USER_PER_IP=off` allows it |
| Public, no login | `GET /lanchat.crt` (the certificate, never the key), `GET /health`, `GET /config`, `GET /lan-addresses`, `POST /link-preview` |

**The admin**

| What | Where |
| --- | --- |
| The page | `https://<address>:8443/admin` (and `/admin/`). Nothing on the main page links to it. The first passcode can only be set from the server computer, at `https://localhost:8443/admin` |
| Set up, sign in, sign out | `POST /admin/setup` `{"passcode":"123456"}` (local only), `POST /admin/login` `{"passcode":"123456"}`, `POST /admin/logout`. Setup and login answer `{"token":"…"}` |
| Using the token | Send it as `Authorization: Bearer <token>`. It lasts 12 hours, and the app keeps it for the browser tab, so a refresh stays signed in. Five wrong passcodes make the address wait a minute |
| Rooms | `GET /admin/rooms`, `POST /admin/rooms` `{"code"?:"ABC234","name"?:"Design"}`, `POST /admin/room` (lock, passcode, rename, list nearby), `POST /admin/room/delete` `{"code":"ABC234"}` |
| Settings | `GET /admin/session` (is the token good?), `POST /admin/passcode` `{"current","next"}`, `POST /admin/branding`, `POST /admin/files` |

```sh
# Sign in as the admin and list the rooms (use -k only until the certificate is installed here)
token=$(curl -s https://<address>:8443/admin/login -H 'content-type: application/json' -d '{"passcode":"123456"}' | sed -E 's/.*"token":"([^"]+)".*/\1/')
curl -s https://<address>:8443/admin/rooms -H "authorization: Bearer $token"
```

## Layout

```
server/   TypeScript + ws: HTTPS/WSS signaling (version-3 protocol, rooms,
          roster, heartbeat, origin/throttle checks, SDP/ICE routing only)
          + production entrypoint serving app/dist and /health
app/      Svelte 5 + Vite + Tailwind 4: join flow, durable direct chat
          (IndexedDB, ack/retry, unread, drafts, typing, export/clear),
          bounded file transfer (consent, chunking, integrity),
          groups without a host, 24-hour photo statuses, themes, and
          peer pair lifecycle (perfect negotiation, reconnects for as long
          as it takes)
spike/    The small Phase 0 test page the dev server also serves (kept for the early evidence)
RELEASE_NOTES.md
          every version: what changed, what to do when upgrading
docs/     protocol-events.md (signaling), payload-events.md (DataChannel),
          operator and release runbooks, history/ (old roadmaps and reports),
          decisions/, dependency and license inventory
scripts/  gen-certs.sh, package.mjs, verify-bundle.mjs, network-audit.mjs,
          licenses.mjs — local certs, versioned bundle and release audits
```

## Building from source and developing

```sh
pnpm install
pnpm gen:certs   # certs/ (gitignored): a local authority (10 years) + server certificate (1 year), SAN covers LAN IPs
pnpm dev         # signaling: https://localhost:8443 (+ LAN URL printed)
pnpm admin status   # the 6-digit admin passcode: status | set-passcode | reset
pnpm app         # app dev server: https://localhost:5174 (same certs)
pnpm test        # Vitest: server (room/signaling) + app (client state machines)
pnpm typecheck   # tsc --noEmit (server)
pnpm --filter @lanchat/app check   # svelte-check (app)
pnpm --filter @lanchat/app build   # the browser checks use the built app
pnpm e2e         # browser checks: real app, real server, headless Chrome, several people (see e2e/README.md)
```

Open `https://localhost:5174/admin` on the LAN machine, choose the admin
passcode and make a room. Then open `https://localhost:5174` on that machine and
on any device that has installed the CA (`certs/ca.pem`; the main page has the
steps for Mac, Windows, iPhone and Android, and `docs/PHASE_0_RUNBOOK.md` has more).
Join the room by its code on both ends, each under a different name; the roster
and live channel states show up immediately. Start a DM from People, exchange messages, and
use the paperclip to offer a file (the receiver must accept).

## Release bundle

```sh
pnpm package        # release/lanchat-<version>.tar.gz
cd release/lanchat-<version>
bash scripts/gen-certs.sh
node server.mjs     # app + WSS on https://localhost:8443
```

`GET /health` reports version/protocol/uptime. `pnpm verify:bundle` checks a
running bundle, `pnpm network:audit` scans for external runtime references,
and `pnpm licenses:report` refreshes the dependency inventory. See
`docs/OPERATOR_RUNBOOK.md` for install, certificates, firewall, backup,
upgrade/rollback and known limits.

## Direct chat and files

- Local history/profile/files/statuses/stickers live in IndexedDB (schema v6); small
  identity and theme preferences live in localStorage. No server-side history.
- Delivery: `queued → pending → sent → delivered`, or `failed` with manual
  retry. `delivered` requires the receiver's ack after its durable write. No
  read receipts.
- Emoji and stickers: an emoji picker that docks under the message box (the
  chat moves up to make room) with the device's own emoji font, search, a
  frequently-used row, a strip that jumps between categories, and skin tones
  (press and hold, right click, or the Menu key; the tone chosen for an emoji
  is remembered). Three built-in sticker packs drawn for LAN Chat (faces,
  notes, work), notes you write yourself, and custom stickers made from a photo. Messages of 1–3 emoji show large. Nothing is
  downloaded and no animation library is used.
- Offline delivery (direct chats): messages to someone offline wait on the
  sender's device, survive a reload, and go out in order when both are next
  online in any room. They can be cancelled while waiting. Groups and files
  still need the other side online.
- JSON export per chat or all chats includes messages, file metadata and the
  profile (all chats also adds custom stickers), not bytes or statuses.
  Clear history preserves profile/theme.
- Move history to a new device: Settings → Move to another device shows a QR
  code. Open it on the new device and join the room. The chats, profile and
  custom stickers go straight across the room's connection. The code works
  once, for 10 minutes. Settings → Import history merges an export file
  instead, skipping anything already there. File bytes stay on the old
  device.
- Files: no app limit between computers, 100 MiB on phones, 25 MiB in groups;
  ≤16 KiB chunks, consent before bytes, 5 min offer expiry,
  SHA-256 integrity, one transfer per direction, bounded backpressure, retry
  from zero. Completed files have an explicit Download action.
- Previews: completed pictures show inline and open full size; video and
  audio play inline; PDFs open in a bundled pdf.js viewer (pages, zoom, Save);
  Markdown files render as sanitized HTML that never loads remote images or
  runs script. Text, code, log and diff files up to 1 MiB open with line
  numbers. Everything else stays download-only. All previewing happens in
  the browser, and the pdf.js decoders, fonts and CMaps are served by this
  server under `/pdfjs/`.
- The first link gets a local card. Rich previews default to off in the next release.
  If the host sets `LINK_PREVIEWS=on`, the sender can press **Get link preview** to share
  the URL, including its query, with the server and site. Receiving a card makes no site request.
  On v0.13.0 set `LINK_PREVIEWS=off` to disable automatic website fetching.
- Disappearing messages (direct chats): off, 5 minutes, 1 hour, 24 hours or
  7 days, set per chat from the timer button. Both people see a notice when
  it changes. Messages and files are deleted that long after delivery on
  both devices, and are never exported.
- Groups: any number of people (the limit is checked quietly when one is made),
  no host. Every member sends to every other member; delivery is tracked for
  each person; a returning member is brought up to date by anyone who has what
  they missed (latest 500 messages). Files go from the sender to each member
  who accepts. Any member can set the group's name, picture and description.
- Statuses: one photo + optional caption per peer, 24-hour expiry, direct
  room-peer delivery, late-join requests while the author is online.

## For developers

- Code: type ``` fences or backticks; blocks have Copy and Wrap and are
  highlighted in black and white.
- A long paste can be sent as a file. Text, code, log and diff files open with
  line numbers.
- The Chats search box also searches message history, on your device.
- A tools panel formats JSON, decodes JWTs, Base64 and URLs, and converts
  times. Nothing is sent.

## AI assist (0.7, off by default)

"Improve my draft" rewrites what you typed (fix grammar, shorter, friendlier,
more formal) with a model you choose. It is off until the person who runs the
server allows a model address with `AI_ORIGINS` (see `docs/OPERATOR_RUNBOOK.md`).

- Your browser calls the model directly. AI requests bypass the LAN Chat server. Nothing is read until you press the button, and the
  result only fills the message box: you decide whether to send it.
- Settings → AI assist: choose Ollama (on this device) or a cloud model with an
  OpenAI-style API, press Test connection, pick a model. A **Local** or
  **Cloud · host** badge shows where your draft goes; a cloud target asks once
  per host before the first draft is sent. An Ollama model that is routed to a
  cloud (its list shows a remote host) is badged Cloud.
- A key is kept in memory unless you tick "Remember on this device", and is
  never part of a history export or the move QR.
- Ollama: from a page opened as `https://localhost:…` it works as is. From the
  LAN address, start Ollama with `OLLAMA_ORIGINS=https://<lan-ip>:<port>`.
  On a phone `localhost` is the phone, so use a cloud model there.

Scope and design: `docs/history/ROADMAP_0.7.md`.

"Explain" reads a code block or text you pick, which may be someone else's, and
asks only a model on this device: a cloud model, or an Ollama model that is
routed to one, is refused before any text is sent.

## Room lifecycle

- only the admin makes rooms, at `/admin` (a 6-digit passcode, set first on the
  server computer); they are saved in `data/` and stay until deleted. An unknown code
  is refused
- invite with a QR code: `/?room=CODE` opens the app with the code filled in;
  a second QR code downloads the server certificate (`/lanchat.crt`) for a
  new device
- room controls: the signed-in admin can lock a room, set a passcode, remove
  someone (they cannot rejoin while the room exists), pin an announcement and
  delete it, from inside the room or from the Admin screen
- nearby rooms: the admin can show a room as "Visible on this network" and name
  it. The landing screen then lists it (name and head count only, never the
  code or who is inside) with an "Ask to join" button. Any member can let the
  person in or decline; approval gives a one-time token that replaces the
  passcode, so the person joins without ever seeing the code. Locked and full
  rooms take no requests. `ROOM_DISCOVERY=off` turns the list and requests off
- roster updates broadcast on join, leave, takeover, and sweep
- a join from the same browser profile (persistent profile id) **takes over**
  that seat, with the same name or a new one (old socket gets `session-taken`);
  the new tab continues cleanly. A name belongs to one person: the same name
  from another browser profile is refused, and so is a second name from an
  address that is already in the room (one device, one user)
- rooms come back after a server restart; meanwhile people already connected
  keep chatting, and the app keeps trying (backoff up to 15 s) for as long as
  it takes, rejoining by itself and straight away when the network returns
- host-candidate-only ICE: DataChannels establish device-to-device; the server
  is never involved in payload traffic

## Ground rules

- Server = connection setup only. Chat/file/status payloads travel browser
  to browser over WebRTC DataChannels, host-candidate ICE, no STUN/TURN.
- Rooms = signaling boundary (6-char code, made by the admin, saved on the
  server without any content).
- Bounds: a message of any length (sent in pieces; refused quietly past 1 MiB); group files ≤25 MiB; 16 KiB chunks with bounded
  bufferedAmount backpressure; offers expire after 60 s; delivery = receiver
  ack after durable local write.
- Groups have no host (0.10): the person who made one is a member like any
  other. The server is still needed to find people and to join or reload, but
  not to carry on chatting with people already connected.

## License

MIT — see `LICENSE`. Copyright (c) 2026 vignarajj.
