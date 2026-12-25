# LAN Chat operator runbook

Applies to the versioned bundle `lanchat-<version>.tar.gz` (Phase 6). The
bundle is a single HTTPS origin: static app + WSS signaling on one port.
It has no cloud, CDN, telemetry, STUN or TURN dependency. The one outside
request it can make is a link preview (§6). On `main`, previews are off by default. With the published 0.13.0 release, set `LINK_PREVIEWS=off` explicitly.

Short versions: [install](INSTALL.md), [troubleshooting](TROUBLESHOOTING.md). This page has the detail.

## 1. Supported baseline

| Component | Qualified version |
|---|---|
| Server runtime | Node.js 26.x |
| macOS browser | Chrome 158 (headless and headed profiles used) |
| Android browser | Jelly WebView / Chromium 140 on Pixel 3, Android 15 |
| Additional peers | Headless Chrome 158 profiles on macOS |
| Package manager (build only) | pnpm 12.21 |

Edge, Firefox and Safari are **unverified** and must not be advertised as
supported until they pass the same checks. The app requires a secure context
(HTTPS/WSS) on every device; a loopback exemption does not apply to LAN
addresses.

## 2. Install

```sh
tar -xzf lanchat-<version>.tar.gz
cd lanchat-<version>
mkdir -p certs
# Generate a certificate whose SAN covers localhost and every LAN IP/name:
bash scripts/gen-certs.sh
node server.mjs
```

The server prints the LAN URLs. Default port is **8443**; keep the scheme,
hostname and port stable because browser storage is origin-scoped. Changing
any of them can make existing local history unreachable.

Environment overrides:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8443` | HTTPS/WSS listen port |
| `CERT_DIR` | `./certs` | Directory containing `key.pem` and `cert.pem` (and `ca.pem`, see section 3) |
| `STATIC_DIR` | `./app/dist` | Built frontend |
| `DATA_DIR` | `./data` | Where the admin's settings and the rooms are kept (0.9). See "Admin" below |
| `LANCHAT_ROOT` | bundle directory | Base for certs/static paths |
| `LANCHAT_VERSION` | bundle version | Reported by `/health` |
| `LINK_PREVIEWS` | `off` | Set `on` to allow explicit preview requests. On v0.13.0 set `off` explicitly. |
| `AI_ORIGINS` | empty (off) | Comma-separated model origins that people may call from their own browser for AI assist (0.7), for example `http://localhost:11434,https://api.example.com`. Empty leaves the Content-Security-Policy exactly as it was. Each entry is appended to `connect-src`. See "AI assist origins" below |
| `LANCHAT_HOSTNAME` | unset | [Trusted hostname](INSTALL.md#trusted-hostname) for the updated source. Use a DNS name without scheme or port. Supply the full chain and key in a separate `CERT_DIR`. Use the issuer for renewal. |
| `ONE_USER_PER_IP` | `off` | Set to `on` to restrict each IP to one profile per room. Shared addresses can represent multiple people. The same profile can reconnect. |
| `ROOM_DISCOVERY` | `on` | `off` turns the nearby-rooms list and join requests off: nobody can list a room, ask for the list or ask to join. The admin must opt each room in even when it is on |

Health check (no message content, room codes or tokens):

```sh
curl -sk https://localhost:8443/health
# {"ok":true,"version":"0.13.0","protocol":4,"rooms":0,"linkPreviews":false,"roomDiscovery":true,"aiOrigins":[],"uptimeSeconds":…}
```

### Admin

Only the admin makes rooms. There is one admin passcode of **6 digits**, and
no account or user name.

- **Set it first**, straight after the first start: open the app **on the
  server computer** at `https://localhost:8443/admin`. Other computers
  cannot set the first passcode, so nobody on the network can claim a new
  server. On a server with no screen, stop it and run
  `node server.mjs admin set-passcode`.
- After that, sign in from any device with the passcode. A sign-in lasts for
  that browser tab, at most 12 hours, and ends when the server restarts.
- Five wrong tries from one address make it wait a minute, doubling up to an
  hour; after 20 wrong tries from other computers in all, they all wait. The
  server computer is never locked out by other people's tries.
- **A forgotten passcode cannot be recovered.** Stop the server and run
  `node server.mjs admin reset`. It asks you to type `RESET`, then erases the
  passcode, every saved room, the app name, the logo and the file size limit.
  Chats and files in people's browsers are not touched.
- `node server.mjs admin status` says whether a passcode is set and where the
  file is. `set-passcode` and `reset` refuse to run while the server is up.
- From a checkout, the same commands are `pnpm admin status`,
  `pnpm admin set-passcode` and `pnpm admin reset`.

### AI assist origins

`AI_ORIGINS` is the operator's switch for bring-your-own-model AI assist
(`docs/history/ROADMAP_0.7.md`). The person's browser calls the model directly, so this
server never sees a draft, a key or an answer; the setting only lets the page
make that call. When the model is on the person's own device, they can also ask
it to explain a code block or text they pick, which may be someone else's
message; the app refuses to do this with a cloud model. Rules, checked when the
server starts:

- an entry is an origin only: `scheme://host[:port]`, with no path, query,
  fragment, user name, password or wildcard;
- `https://` for any host; `http://` only for `localhost`, `127.0.0.1` or
  `[::1]`, because browsers block an HTTPS page from calling plain http
  elsewhere;
- at most 10 entries, none repeated.

A bad entry stops the server with a message that names it; it is never
trimmed silently. The startup log says "AI assist off" or lists the origins,
and `/health` reports them as `aiOrigins`. A local Ollama also has to accept
this page's origin: start it with `OLLAMA_ORIGINS` including the LAN Chat
address, because it accepts only loopback origins by default. On a phone,
`localhost` is the phone.

From a checkout, `LANCHAT_URL=https://localhost:8443 pnpm verify:bundle`
checks health, the app shell, asset MIME/headers, SPA fallback and traversal
rejection.

## 3. Certificates and firewall

- `scripts/gen-certs.sh` creates a local authority (10 years) and a server certificate signed by it
  (1 year) with SANs for localhost and current LAN IPv4 addresses. `--if-needed` renews only the server
  certificate, and only when it ends within 30 days or an address is missing; devices need nothing. The service
  checks every day. The server warns in its log, `/health` and the admin screen, which also lists where people
  join (each address, its certificate verdict, Copy and a QR code). Details: `docs/SERVER_OPERATIONS.md`.
- Install `certs/ca.pem` as a trusted CA on every pilot device. See
  `docs/PHASE_0_RUNBOOK.md` for macOS, Android, iOS, Windows and Linux steps.
- The server also serves the certificate at `/lanchat.crt` (the public
  certificate blocks only, never the key). In the app, Invite with QR code →
  New device? shows a QR code for it plus the Android and iPhone steps. The
  first download shows a browser warning, because the device does not trust
  the server yet.
- `/lan-addresses` lists the server's LAN IPv4 addresses. When the app is
  opened as `https://localhost`, the invite dialog uses one of them, so the QR
  code points somewhere a phone can reach. Keep every LAN address in the
  certificate's SAN (`scripts/gen-certs.sh` does this).
- Open the HTTPS port (default 8443) in the host firewall. Do not expose the
  service to the internet.
- If a device cannot establish trust, stop: the pilot baseline is not met.

## 4. Data and backup

### On the server

`data/admin.json` (readable only by the account that runs the server) holds
what the admin set: the passcode and room passcodes as hashes; each room's
code, name and controls, and the ids and nicknames of its members; the app name
and logo; the file size limit; and for each person who has a rejoin PIN, their
name, a hash of the PIN and the public keys of up to ten browsers (at most 2000
people). A 6-digit PIN can be found from its hash by trying them all, so keep
the file and its backups private. `admin reset` erases the people too. Messages and files never reach the server, so
none are in it. Back it up together with `certs/` using
`node scripts/backup.mjs create` (safe while the server runs; see `docs/SERVER_OPERATIONS.md`,
which also covers running as a service). If the
file is damaged the server says so and does not start: restore it, or reset.

### In each browser

- IndexedDB holds conversations, messages, groups, file blobs and statuses.
  localStorage holds only the profile id/nickname/avatar and theme.
- Storage is **best-effort** on the qualified devices (`navigator.storage
  .persisted()` returned false). The browser may evict it. Export anything
  that must be kept.
- Export from Settings → Export all chats, or per chat → Export. The file is
  encrypted with a passphrase unless the person chooses otherwise. JSON contains
  messages, file metadata and the profile (all chats also has custom
  stickers), never file bytes or statuses.
- Settings → Import history merges an export file into a browser, skipping
  records already there. Settings → Move to another device does the same over
  the LAN: the new device opens the QR link, joins the room and receives the
  history straight from the old device. A browser with no chats takes over
  the moved profile (name, avatar and identity). A browser with chats of its
  own only accepts its own profile's history. Use one device at a time: when
  the new one joins a room, the old one is signed out of it. File bytes are
  not moved; the old device keeps them until its history is cleared.
- App lock (Settings) is set by each person in each browser. The host cannot
  turn it on for them, see whether it is on, or recover a passphrase. A locked
  browser is offline.
- Clearing history preserves profile/theme and never deletes copies other
  peers already received. It cannot revoke screenshots or exported files.
- Statuses expire locally after 24 hours; closed apps cannot guarantee exact
  deletion time, and saved copies cannot be revoked.
- Disappearing messages and files are deleted by each device when due while
  the app is open, otherwise the next time it is opened. They are left out
  of exports. Saved files, screenshots and copies made before deletion
  cannot be revoked.

## 5. Upgrade and rollback

1. Export all chats from the old version.
2. Stop the server (`SIGTERM`/`SIGINT`).
3. Copy the browser profile/IndexedDB if rehearsing on one machine.
4. Extract the new bundle to a new directory; reuse the same certs and the
   same origin (scheme/host/port), and copy the old `data/` folder across (or
   keep it in one place with `DATA_DIR`). Without it the server starts as new,
   with no passcode and no rooms.
5. Start `node server.mjs`; confirm `/health` reports the expected version and
   protocol.
6. Close old tabs on every device, then open the same URL. Allow time for the encrypted history migration. It also encrypts stored files, so keep the page open on devices with many. Check old messages and drafts, then compare device codes in People. Old clients cannot complete the new handshake. Store any JSON exports privately.

**Upgrading from 0.8:** rooms were not saved before, so none are carried over.
Set the admin passcode, then add each room again with **the code people already
use** (Admin → Rooms → Add), and their recent rooms keep working.

**Upgrading to protocol 4 (rejoin PIN):** tell people beforehand. Every browser
has to reload, and the first time each person joins they are asked to choose a
PIN. A name belongs to whoever claims it first, so reset a name (Admin → Names
and PINs) if the wrong person got it. Anyone who used two browsers enters the
same PIN in the second.

Rollback:

- From protocol 4 there is no server-only rollback: the upgraded app cannot join an older server, and IndexedDB v8 cannot be opened by older clients (0.13.0 uses v6). Use a forward fix. Never clear site data to roll back.
- An older server ignores the `people` list in `admin.json` and drops it at its next save, so every PIN is lost. Back up `data/` first if you try one.
- Going back from 0.10 to 0.9: no schema change (the database stays at version
  6). Groups of more than five people do not work there. Groups made under 0.10 have no host, so 0.9 shows them as hosted by
  whoever made them and unavailable while that person is away; messages sent
  in pieces arrive as separate pieces, and 0.9 cannot read group pictures or
  descriptions. Tell people to reload their tabs.
- Going back from 0.9 to 0.8: 0.8 ignores `data/`. Rooms are made by whoever
  joins first again, and the admin's rooms, name, logo and file limit are not
  used (they are still there after upgrading again). The new built-in stickers
  show as "Sticker"; written notes still show. Open tabs must be reloaded.
- Rehearse with a copied disposable profile before touching a pilot profile.
- Going back from 0.8 to 0.7: no schema change, but 0.7 cannot read files that
  0.8 kept on disk (those over 25 MiB) and shows them as no longer stored. Ask
  people to Save them first. Formatted messages show as plain words.
- Going back from 0.7 to 0.6: no schema change, but 0.6 has no screen for AI
  settings. Ask people who ticked "Remember on this device" to press
  Settings → AI assist → Remove AI settings first; otherwise the key stays in
  that browser's storage.

## 6. Operations and diagnostics

- Server logs contain startup, version and connection errors only. They must
  not contain message content, room codes or bearer tokens.
- `GET /health` returns version, protocol, room count, whether link previews
  and the nearby-rooms list are on, and uptime.
- Rooms are saved in `data/` and come back after a restart. Clients reconnect
  for as long as it takes (backoff up to 15 s, straight away when the network
  returns); people already connected keep chatting meanwhile. The log records admin sign-ins
  that were refused and PIN resets, with the address, and never a passcode or a
  PIN.
- No WAN-disconnected operation is promised for first load unless the bundle
  has already been loaded from the LAN origin. Optional AI requests go directly from the browser to the chosen model.

### Link previews (the one outside request)

Previews default to off in the source build. Check `/health` for `"linkPreviews":false`.
To enable them, set `LINK_PREVIEWS=on`, restart the server and reload clients. **Get link preview**
sends the URL to `POST /link-preview`. The server can request the page and its picture. The site
sees the server address and the URL query, which may contain secrets. The browser strips the fragment.
The server caches results. Cancelling cannot retract an earlier request.

A sender on an older client may still post URLs automatically. Keep previews disabled and reload all
clients when upgrading. On rollback to v0.13.0 use `LINK_PREVIEWS=off` explicitly. This prevents
external fetching but old clients can still send URLs to the host. Optional AI is configured separately.

- Only `http`/`https` on ports 80/443, no user:password in the link, at most
  3 redirects. Every address (after DNS, and after each redirect) must be
  public: loopback, private, link-local, CGNAT, multicast and reserved IPv4
  and IPv6 ranges are refused, so the server cannot be used to reach the LAN
  or itself.
- Limits: 6 s per preview, 512 KiB page, 1 MiB picture (compressed responses
  are capped after decoding), HTML pages only, 30 previews per minute per
  client address, 4 at a time, results cached for 10 minutes (200 entries).
- Only pages from this server's own origin may ask; others get 403.
- A link that gets no preview is a normal 200 answer with `ok:false`, so it
  leaves no browser console error.

### Server limits and security headers

The signaling server enforces these limits itself; there is nothing to
configure for a pilot.

| Limit | Value | What a client sees |
| --- | --- | --- |
| Signaling frame size (`MAX_FRAME_BYTES`) | 64 KiB | Socket closed with code 1009. Real SDP offers are a few KiB. |
| Open sockets per IP (`MAX_CONNECTIONS_PER_IP`) | 16 | Upgrade refused with HTTP 429. A slot frees when the socket closes. |
| Frame rate (`FRAME_LIMIT`) | 120 per 10 s | Extra frames dropped, with one `throttled` error per 10 s violating window; the fifth violating window closes the socket (1008). |

The constants live in `server/src/protocol.ts`. If a device behind one
address (for example a shared host running many tabs) hits the 429, close
unused tabs first; raise the constant only with a release decision.

Every static response carries `X-Content-Type-Options: nosniff`,
`Referrer-Policy: no-referrer` and `X-Frame-Options: DENY`. HTML responses
also carry a Content-Security-Policy:

- `script-src 'self'` plus the SHA-256 hash of each inline script in the
  served HTML. The server computes the hash from the file it serves, so a
  rebuilt bundle never drifts from its policy. `'unsafe-inline'` is never
  allowed for scripts.
- `connect-src 'self' wss:`, `img-src 'self' data: blob:` (avatars, status
  photos), `style-src 'self' 'unsafe-inline'` (Svelte style attributes),
  `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`.

`scripts/verify-bundle.mjs` checks these headers. A CSP violation in the
browser console after an upgrade is a stop condition: roll back and report
it.

The PDF viewer loads pdf.js on demand: its worker from `/assets/` and its
data files from `/pdfjs/` (CMaps, two fonts, an ICC profile and image
decoders served as `application/wasm`). `verify-bundle.mjs` fetches a sample
of each. A PDF that will not open in the viewer can still be saved and opened
in another app.

## 7. Known limits (do not hide these)

- Trusted LAN pilot only; nicknames are self-asserted, not authenticated
  identities. The rejoin PIN keeps a name with whoever claimed it first in a
  room; it does not say who that was.
- Room controls (lock, passcode, remove, listing) belong to the admin and are
  saved with the room. Removal bars every browser of that person, but someone
  who clears their browser data and picks another name is new; lock the room to
  keep newcomers out.
- There is one shared admin passcode; anyone who knows it is the admin.
- The file size limit is applied by the app on both ends. Files go from device
  to device, so the server cannot enforce it: a modified app could ignore it.
- Nearby rooms: a listed room's name and head count are visible to anyone
  who can reach this server, and the room list is not authenticated. Any
  member of a room can let a person in, so a listed room is only as private
  as its least careful member; the admin can remove someone afterwards. The
  name a requester gives is self-asserted, like every nickname. Turn the
  feature off with `ROOM_DISCOVERY=off`; the admin must opt each room in. An
  open landing page keeps one browsing connection, which counts toward the 16
  connections allowed per address.
- Offline delivery covers direct text messages only, and only from the
  sender's own browser: both people must be online in a room at the same
  time for it to arrive. There is no cross-device sync, read receipts, host
  migration, background delivery or push notifications.
- Disappearing messages are deleted by the other person's app, on its own
  clock; a modified app could keep them. They are for direct chats only.
- A history move copies chats; it does not sync them. Each device keeps its
  own copy after the move, and messages that arrive at one later never
  reach the other. Anyone who sees the move QR code within its 10 minutes
  and is in the room first can receive the history.
- A group has no host: it works while at least two of its members are
  connected to each other, and members who were away are brought up to date
  by any member who has the messages (the latest 500 per group; files missed
  are not sent again). The server must be running for anyone to join, reload
  or find people; people already connected do not need it. Run it on a
  machine that stays on.
- Group files are capped at 25 MiB, and direct files at 100 MiB on phones
  (computers have no cap; large files use the browser's private disk storage); statuses at 1 MiB after compression. Group
  fanout is three members at a time from the sender's device and depends on
  its uplink. Every member of a group holds a direct link to every other, so a
  group or room of many people is limited by what each device and the Wi-Fi
  can carry, not by a figure the app shows; it refuses a 101st person with a plain message.
  The server allows 100 people in a room and 1,200 signaling frames per client
  per 10 s (`MAX_SOCKETS_PER_IP` raises the per-address socket cap, for tests
  with many tabs on one computer).
- Link previews show what the site served to the server, and a sender's
  modified app could send any title or picture. A card therefore always
  starts its site line with the link's real host name, and nothing opens
  until the person clicks it.
- Host-candidate-only ICE: no STUN/TURN. AP isolation, firewall rules or
  certificate failure are stop conditions, not workarounds.

## 8. Release authorization

This release went out **without the real-device pilot**, on the owner's decision
recorded in `docs/RELEASE_READINESS.md`. Do not claim
production readiness, broad browser support or public hosting.