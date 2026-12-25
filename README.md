# LAN Chat

[![Latest release](https://img.shields.io/github/v/release/vignarajj/lanchat?label=release)](https://github.com/vignarajj/lanchat/releases/latest)
[![CI](https://github.com/vignarajj/lanchat/actions/workflows/ci.yml/badge.svg)](https://github.com/vignarajj/lanchat/actions/workflows/ci.yml)
[![MIT licence](https://img.shields.io/github/license/vignarajj/lanchat)](LICENSE)
![Node 26 or newer](https://img.shields.io/badge/node-%E2%89%A5%2026-339933)
![macOS and Linux](https://img.shields.io/badge/server-macOS%20%7C%20Linux-lightgrey)

**Chat and share files with people on the same trusted Wi-Fi.** Run one small server on a Mac or Linux computer. Everyone else joins in a browser, without an account or a cloud service.

[Quick start](#quick-start) · [Workspace](#workspace) · [Screenshots](#a-look-at-it) · [How it works](#how-it-works) · [Test results](#how-far-to-trust-it) · [User guide](docs/USER_GUIDE.md)

[![A workshop group planning a meeting in LAN Chat, with a pinned contact, direct messages and an unsent draft](docs/screenshots/workspace.png)](docs/screenshots/workspace.png)

> **Which version shows these screens?** [Build from main](#building-from-source-and-developing) for the redesigned workspace, recovery improvements, signed messages, encrypted local storage and the app lock. The [npm quick start](#quick-start) installs the published release, currently 0.13.0.

## Workspace

Use **Chats** for conversations, **People** to see who's connected and **Files** to follow transfers. A group can keep talking while its creator is away. A returning member catches up from peers who have the messages.

| To do this | In the workspace |
| --- | --- |
| Find a conversation | Press **⌘K** or **Ctrl+K** to search names and local messages. |
| Keep a chat close | Pin it once. Collapse **Pinned**, **Groups** or **Direct messages** to save space. |
| Make it yours | In **Settings → Appearance**, choose one of six palettes, then pick a primary colour or paste a hex code. The preview updates immediately. |
| Adjust readability | Choose light, dark or system mode, 14, 16 or 18 px messages, compact spacing and desktop sidebar previews. Preferences stay in this browser. |
| Follow up | Open a conversation name for members or shared files. Save a message or code block to searchable local notes. |
| Chat on a phone | Use the back arrow to return to the list. Open **+** for available extras such as polls, games and developer tools. |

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

**Skip certificate installation on phones and computers.** The updated source supports a hostname such as `https://chat.example.com:8443` with a trusted certificate and local DNS. [Set up a hostname](docs/INSTALL.md#trusted-hostname). The default IP setup below uses a local authority.

<details>
<summary><strong>IP mode only · Install the local certificate once per device</strong></summary>

The host creates a local certificate authority. **Verify the certificate with the host through a separate channel before trusting it.** Installing a certificate authority can affect trust beyond LAN Chat.

1. Ask the host for the correct address and certificate. Open `https://<host-address>:8443/` on the same Wi-Fi.
2. Follow **Install the certificate** for your device. If you cannot verify the certificate or the address, stop and ask the host.
3. Reopen the address and check that the browser trusts it. Enter your name and the six-character room code. An invite link fills in the code for you.

</details>

<details>
<summary><strong>Trying it alone, with two browsers on one computer</strong></summary>

The source build allows several profiles to share an IP. Each needs a distinct name in the room. When a name is taken, select the suggested alternative. If you use the older npm release, enable shared connections explicitly.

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

The host manages rooms and introduces browsers. Messages and files travel directly between devices over encrypted WebRTC data channels. This protects them in transit. The source build signs direct and group messages. In **People → Verify device**, compare the codes in person or on a trusted call before selecting **Codes match**. A shield identifies messages from a device you verified. Saved messages, files and notes are encrypted in this browser. Turn on **Settings → App lock** to require a passphrase to open them. See [storage and verification limits](SECURITY.md#what-encryption-protects). Existing connections can keep working if the server stops. Joining, reloading and finding new people need the host online.

**History lives in each browser.** Keep the same server address and browser profile to keep seeing the same history. Export important chats and notes before clearing browser data. Save file contents separately.

**Optional requests can leave the network.** Rich link previews start off on `main`. On the published 0.13.0 release, set `LINK_PREVIEWS=off` to prevent automatic website requests. The host must enable them and the sender must request a preview. The host and website then receive the URL including its query. Optional AI tools send selected content to the configured model. See [operator settings](docs/OPERATOR_RUNBOOK.md).

## How far to trust it

Use LAN Chat with people you trust. A room code controls entry. Anyone can choose an available name, so compare device codes independently. Confirm recipients before sharing sensitive files. Keep the server off the public internet. See [known limits](SECURITY.md).

The [24 December 2026 run](https://github.com/vignarajj/lanchat/actions/runs/51539576238) tested [360fa4f](https://github.com/vignarajj/lanchat/commit/360fa4fd650c9cf91d2017bc7583a322f555accb) with synthetic accounts.

| Check | Result |
| --- | --- |
| Automated checks | 861 unit and server tests, 18 UI tests, 5 recovery report tests and 13 backup checks passed. |
| Browser sessions | All 29 Chrome scenarios passed. A browser rejoined the server within 15 seconds on each of three simulated outages. Workspace checks included keyboard search, draft retention and a 320 px layout. |
| Recovery | Ten clients in two groups retained all 384 messages with matching IDs and text across three server restarts and eight reloads in 32 minutes. Median page heap rose from 6.8 to 13.3 MiB, close to the 13.6 MiB test limit. |
| Files | Two desktop profiles on one host transferred 500 MB. The saved file matched the source SHA-256. Interrupted transfers restart from zero. |
| Installation | Clean npm installation, Linux service recovery and upgrade and rollback with 0.13.0 passed. Three browser profiles kept their history. |

**Where testing stops** · The 100-member test uses simulated connections. Phone images use emulated viewports. The [device pilot](docs/PILOT_SCRIPT.md) still covers real Wi-Fi interruptions, phone sleep, QR joining, cross-device transfers and a physical host reboot. See the [launch checklist](docs/LAUNCH_CHECKLIST.md).

See [release evidence](docs/RELEASE_READINESS.md), [troubleshooting](docs/TROUBLESHOOTING.md) and [how to report a device result](CONTRIBUTING.md).

## Requirements

**The server computer** (runs `pnpm start`, or `node server.mjs` from a release bundle)

- macOS or Linux. macOS is the one tried by hand; Linux only in CI.
- Node.js 26 or newer, plus `bash`, `openssl` and `curl`. pnpm 12.21 is needed only to build from source.
- It stays on and awake, on the same network as everyone, with a fixed address (reserve one in the router):
  browsers keep each person's chats per address, and the certificate names that address. If it changes anyway,
  the service renews the certificate by itself within a day and the admin screen shows the new address
  ([details](docs/SERVER_OPERATIONS.md)).
- Port 8443 (HTTPS and WSS) open in its firewall. Do not expose it to the internet.

**Everyone else** needs a browser that trusts the server certificate. On a trusted hostname, no manual installation is needed.

- HTTPS is required on every device (the app needs a secure context).
- Earlier releases were tried with Chrome 159 on macOS and on Android 15 (a Pixel 3), Edge 159, and Safari on iPhone (iOS 18: the simulator,
  and a hand join on a real iPhone XR). Not tried: Firefox, desktop Safari, iPad.

**The network**

- Everyone on one LAN. Chats and files go straight from device to device (WebRTC), with no cloud and no
  STUN or TURN, so guest networks, "client isolation" and VPNs that block device-to-device traffic stop it
  working.
- **Local IP mode only** requires a certificate installed once per device. The server makes its own local authority (`pnpm gen:certs`); the
  main page has a collapsed "Install the certificate" section with a download (`/lanchat.crt`) and steps for
  Mac, Windows, iPhone/iPad and Android. Until then the browser shows "Not secure".

New to the app? See the [user guide](docs/USER_GUIDE.md): finding a room,
joining and chatting, with screenshots.

## A look at it

These Chrome captures show the source build with sample conversations and an example host address. Open any picture at full size.

<table>
  <tr>
    <td width="50%" valign="top"><a href="docs/screenshots/appearance.png"><img src="docs/screenshots/appearance.png" alt="Lagoon palette with a custom gold primary colour and compact spacing"></a><br><strong>Appearance and live preview</strong></td>
    <td width="50%" valign="top"><a href="docs/screenshots/chat-desktop.png"><img src="docs/screenshots/chat-desktop.png" alt="Two people reviewing a JavaScript function with Copy and Wrap controls"></a><br><strong>Direct chat and code</strong></td>
  </tr>
  <tr>
    <td width="50%" valign="top"><a href="docs/screenshots/poll-desktop.png"><img src="docs/screenshots/poll-desktop.png" alt="Three group members choosing a hiking route"></a><br><strong>Group poll in dark mode</strong></td>
    <td width="50%" valign="top"><a href="docs/screenshots/notes-desktop.png"><img src="docs/screenshots/notes-desktop.png" alt="A workshop checklist saved in the local notes editor"></a><br><strong>Personal notes</strong></td>
  </tr>
  <tr>
    <td width="50%" valign="top"><a href="docs/screenshots/people-desktop.png"><img src="docs/screenshots/people-desktop.png" alt="The People screen showing two connected peers"></a><br><strong>People on this network</strong></td>
    <td width="50%" valign="top"><a href="docs/screenshots/admin-desktop.png"><img src="docs/screenshots/admin-desktop.png" alt="Admin page with an example join address and room controls"></a><br><strong>Room administration</strong></td>
  </tr>
</table>

### On a phone

<table>
  <tr>
    <td width="33%" valign="top"><a href="docs/screenshots/join-phone.png"><img src="docs/screenshots/join-phone.png" alt="Name, room code and join button"></a><br><strong>Join a room</strong></td>
    <td width="33%" valign="top"><a href="docs/screenshots/group-phone-dark.png"><img src="docs/screenshots/group-phone-dark.png" alt="Weekend hike group on a narrow screen"></a><br><strong>Group chat</strong></td>
    <td width="33%" valign="top"><a href="docs/screenshots/phone-compact.png"><img src="docs/screenshots/phone-compact.png" alt="Dark chat with larger text and a gold send button"></a><br><strong>Compact spacing</strong></td>
  </tr>
</table>

<details>
<summary>App lock, certificate setup and more group views</summary>

<table>
  <tr>
    <td width="67%" valign="top"><a href="docs/screenshots/app-lock-desktop.png"><img src="docs/screenshots/app-lock-desktop.png" alt="App lock settings with a passphrase, a 15 minute time limit and Lock now"></a><br><strong>App lock settings</strong></td>
    <td width="33%" valign="top"><a href="docs/screenshots/app-lock-phone.png"><img src="docs/screenshots/app-lock-phone.png" alt="The locked app asking for its passphrase"></a><br><strong>Locked</strong></td>
  </tr>
</table>

<table>
  <tr>
    <td width="33%" valign="top"><a href="docs/screenshots/join-phone-certificate.png"><img src="docs/screenshots/join-phone-certificate.png" alt="Certificate trust and download guidance"></a><br><strong>Certificate help</strong></td>
    <td width="33%" valign="top"><a href="docs/screenshots/poll-phone.png"><img src="docs/screenshots/poll-phone.png" alt="Trail poll on a phone"></a><br><strong>Vote on a phone</strong></td>
    <td width="33%" valign="top"><a href="docs/screenshots/group-desktop-dark.png"><img src="docs/screenshots/group-desktop-dark.png" alt="Weekend hike conversation in the dark theme"></a><br><strong>Group on desktop</strong></td>
  </tr>
</table>

</details>

## What's new

**On main** · A failed send keeps the draft, including when 100 direct messages are already queued. Delivery acknowledgements wait for local storage. Chat imports restore pins and supported reactions, polls and games. Timed messages stay protected from quoting, reactions and saving to notes even after the timer is switched off. See the [release notes](RELEASE_NOTES.md).

### Published releases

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
| The rules | One seat per browser profile. A different profile can use the same IP with a different name. Set `ONE_USER_PER_IP=on` for a strict per-room IP limit. |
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
# Sign in as the admin and list the rooms after verifying the server certificate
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

For the current workspace, use a fresh checkout with Node.js 26 or later and pnpm 12.21.0. Use a separate folder and free port for testing. Building in the folder of a running installation will replace its web app.

```sh
git clone --branch main https://github.com/vignarajj/lanchat.git lanchat-main
cd lanchat-main
pnpm install --frozen-lockfile
pnpm gen:certs
pnpm --filter @lanchat/app build
PORT=18443 ONE_USER_PER_IP=off LINK_PREVIEWS=off pnpm start
```

Open `https://localhost:18443/admin` on the host. Choose an admin passcode and create a room. Join at `https://localhost:18443/` using two different browser profiles and names. Use this two-profile setup only on a trusted test network. The server listens on network interfaces and the one-person-per-address restriction is disabled for this test process. Stop it with **Ctrl+C**.

For development, run `pnpm dev` and `pnpm app` in separate terminals on a machine with ports 8443 and 5174 free. The app is at `https://localhost:5174/`. Other devices must use the host's LAN address.

### Run the checks

Run `pnpm test:reliability` for the [reliability suite](docs/LAUNCH_CHECKLIST.md#reliability-tests). It simulates offline queues, reconnects, concurrent groups of up to 100 members and interrupted transfers without opening network ports. CI also exercises the packaged server in Chrome.

```sh
pnpm check
pnpm backup:verify
pnpm --filter @lanchat/app build
pnpm e2e
node e2e/workspace.mjs
node e2e/readme-shots.mjs
```

The [browser checks](e2e/README.md) use temporary server data and isolated Chrome profiles. The last two commands write screenshots under `e2e-output/workspace/` and `e2e-output/readme-shots/`.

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

- Local history/profile/files/statuses/stickers live in IndexedDB (schema v8, content encrypted); small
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
  online in any room. Up to 100 can wait per chat. You can cancel them while waiting. Group catch-up uses copies held by members. File transfers require both sides online.
- App lock (Settings): a passphrase opens the chats, files and notes in this
  browser. It locks by itself after 15 minutes without use, or the time you
  choose. A forgotten passphrase cannot be recovered.
- JSON export per chat or all chats, encrypted with a passphrase unless you
  choose otherwise, includes messages, file metadata and the
  profile (all chats also adds custom stickers), not bytes or statuses.
  Clear history preserves profile/theme.
- Move history to a new device: Settings → Move to another device shows a QR
  code. Open it on the new device and join the room. The chats, profile and
  custom stickers go straight across the room's connection. The code works
  once, for 10 minutes. Settings → Import history merges an export file
  instead, skipping anything already there. File bytes stay on the old
  device.
- Files: no app limit between computers, 100 MiB on phones, 25 MiB in groups;
  ≤16 KiB chunks, consent before bytes, 5 minute direct offers, 60 second group offers,
  SHA-256 integrity, one transfer per direction, bounded backpressure, retry
  from zero. Use **Save** to download a completed file.
- Previews: completed pictures show inline and open full size; video and
  audio play inline; PDFs open in a bundled pdf.js viewer (pages, zoom, Save);
  Markdown files render as sanitized HTML that never loads remote images or
  runs script. Text, code, log and diff files up to 1 MiB open with line
  numbers. Everything else stays download-only. All previewing happens in
  the browser, and the pdf.js decoders, fonts and CMaps are served by this
  server under `/pdfjs/`.
- The first link gets a local card. Rich previews default to off on `main`.
  If the host sets `LINK_PREVIEWS=on`, the sender can press **Get link preview** to share
  the URL, including its query, with the server and site. Receiving a card makes no site request.
  On v0.13.0 set `LINK_PREVIEWS=off` to disable automatic website fetching.
- Disappearing messages (direct chats): off, 5 minutes, 1 hour, 24 hours or
  7 days, set per chat from the timer button. Both people see a notice when
  it changes. Messages and files are deleted that long after delivery on
  both devices and omitted from chat exports. Copies, downloads and older backups can survive.
- Groups: up to 100 people,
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
  from another browser profile gets a one-tap alternative. IP limits are opt-in.
- rooms come back after a server restart; meanwhile people already connected
  keep chatting, and the app keeps trying (backoff up to 15 s) for as long as
  it takes, rejoining by itself and straight away when the network returns
- host-candidate-only ICE: DataChannels establish device-to-device; the server
  is never involved in payload traffic

## Ground rules

- The server manages room membership and connection setup. Chat, file and status payloads travel browser
  to browser over WebRTC DataChannels, host-candidate ICE, no STUN/TURN.
- Rooms = signaling boundary (6-char code, made by the admin, saved on the
  server without any content).
- Bounds: messages up to 1 MiB sent in pieces; group files ≤25 MiB; 16 KiB chunks with bounded
  bufferedAmount backpressure; group offers expire after 60 s and direct offers after 5 min; delivery = receiver
  ack after durable local write.
- Groups have no host (0.10): the person who made one is a member like any
  other. The server is still needed to find people and to join or reload, but
  not to carry on chatting with people already connected.

## License

MIT — see `LICENSE`. Copyright (c) 2026 vignarajj.
