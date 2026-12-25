# Security

## Reporting a problem

Please report a security problem **privately**, not in a public issue:

- On GitHub, open the **Security** tab of this repository and choose **Report a vulnerability**.

Say what you found, which version (`/health` on the server shows it), and the steps to see it. A short note is
enough; do not wait to write a full report. This is a small project run by one person, so expect a first answer within
about a week. A fix for something that lets someone read or alter other people's messages or files, or take over
the admin, comes before everything else and goes out as a new version.

## What is in scope

The server (`server/`), the app (`app/`), the install and service scripts (`scripts/`) and the way certificates are
made and handed to devices. In particular: reaching the admin without the passcode, getting past the app lock, joining a room that is locked or
has a passcode, getting in as someone else, reading or changing someone else's chat or files, getting the server to run something or fetch
something it should not, and weakening the content security policy.

## What encryption protects

HTTPS delivers the web app. WSS protects signaling to the host. WebRTC data channels encrypt messages and files in transit between connected devices. The server still provides the application code and peer introductions, sees connection metadata and manages room membership. Trust the host and confirm recipients independently. Display names are self-selected. A trusted hostname simplifies HTTPS setup but does not establish who owns a device.

### Device verification in the source build

Each browser profile on an origin has an ECDSA P-256 signing key. A connection proof covers both profiles, the room, the WebRTC connection IDs and the DTLS certificate fingerprints. First contact remembers the public key. Compare all eight code groups independently before marking a device verified. A changed key blocks the link pending comparison. Removing a badge keeps the key pin.

Direct and group message signatures cover content, sender, room, conversation, message ID, sequence and message options. Relays need the original signature and a known author key. Delivery metadata and timestamps are outside this guarantee. The shield does not certify names, attachments, administrative actions, old messages or imported history. An untrusted host can replace the app itself.

### Who is joining: device keys and the rejoin PIN

The server sends a fresh challenge on every connection. A join, and a request to join, must sign it (with the room or listing and the profile id) with the browser's P-256 signing key. A profile id alone, which other members can see, gets nobody in, and a captured signature is useless on another connection.

A person is a name, a 6-digit PIN and up to ten browsers. A browser the server knows gets in with no PIN. A browser it does not know needs the PIN to use a name that someone in that room has, to use a profile id that is someone's, and to take their place: the right PIN closes their other session in the room, and only theirs. A removed person stays removed in every browser of theirs. The PIN goes to the server inside TLS, is stored as a salted scrypt hash in `data/admin.json`, and is not kept in the browser or written to the log. Five wrong tries for a person, or twenty from one address, within 15 minutes refuse further tries for 15 minutes. Browsers the server knows are not affected.

What it does not do:

- **It is six digits.** Anyone who copies `data/admin.json` can try all million against a hash. Treat the file and its backups like the certificate key.
- **First claim wins.** A name belongs to whoever joins with it first, and so does a profile id the server has not seen, which includes everyone's right after upgrading. The admin can reset a name.
- **Names are held per room,** for as long as the room remembers that member (the last 50). The same name in another room is not protected until its owner has joined there.
- **Removal follows the person, not the human.** A browser the server has never seen, under a name nobody there holds, is a new person, as before. Lock the room or set a passcode to keep them out.
- **Anyone on the network can spend your tries,** which stops you adding a new browser for 15 minutes. It does not affect the browsers you already use.
- **A guessed PIN gets in under your name** as a new, unverified contact. It does not get your chats or groups. Compare device codes for that.

### Encrypted local storage

One AES-256-GCM key in each browser profile seals message bodies and formatting, links, drafts, chat previews, group pictures and descriptions, file names and file bytes, status posts, stickers, notes and the key that signs messages. Each write uses a fresh nonce and is tied to its own record. Received files over 25 MiB are sealed in 1 MiB blocks as they arrive.

That key is stored wrapped. Without an app lock, a key held by the browser unwraps it. This keeps chat text out of a casual look at the stored data. It does **not** stop someone who can open the browser, or who copies the whole browser profile.

### App lock

**Settings → App lock** wraps the key with a passphrase instead (PBKDF2-SHA-256, 600,000 rounds, at least 10 characters). The app asks for the passphrase before it opens anything. It locks when you choose **Lock now**, after a time without use (15 minutes unless changed), and whenever the page is closed or reloaded. Locking one tab locks the others, and going Back to an unlocked page asks again. You are offline while it is locked. A running file transfer puts the automatic lock off. Locking also signs the tab out of the admin page and drops an announcement you pinned. If large files from an older version cannot be encrypted yet, for lack of space, the lock refuses to turn on and says so.

Nobody can recover a forgotten passphrase. The only way on is to erase the chats, files and notes in that browser.

### Encrypted exports

Chat and note exports are encrypted with a passphrase you choose, using the same key derivation and AES-256-GCM. **Save without encryption** still makes a plain JSON file. File bytes are not in either kind.

### What this does not protect

- **An app that is open and unlocked.** Whoever is at the keyboard can read it. Lock the computer or phone too.
- **Details the app searches by:** ids, times, sizes, delivery states, and the names of people and groups. Your profile, recent rooms, known people, settings and an AI key you chose to remember are in the browser's local storage, unsealed.
- **Files you save** to the computer, and unencrypted exports.
- **Malicious code in the browser:** a hostile extension, or an untrusted host that replaces the app.
- **Traces of older data.** Browsers can keep deleted or replaced records in their own files for a while. Turning the lock on does not clean them. Use full-disk encryption.
- **Signing keys from earlier source builds** (after 0.13.0, before this change). They cannot be moved behind the lock without everyone comparing codes again. Browsers coming from 0.13.0 are not affected.

Clearing site data permanently removes the key and the history.

## What is known and accepted

LAN Chat is built for a network whose people you trust. These are known, are written down in
[docs/RELEASE_READINESS.md](docs/RELEASE_READINESS.md) (see "Accepted risks"), and are not security reports:

- Older unsigned clients lack sender authentication. Reload all clients together. New profiles and unverified first contacts require independent checks.
- A member can send as fast as the connection allows. The remedy is the admin's Remove.
- Anyone on the network who can reach the server can see that it exists and open the join page.
- Running it on the open internet is not supported.

## What has been checked

A review of every message handler, the file and piece code, the server and the scripts is in
[docs/SECURITY_REVIEW_0.10.md](docs/SECURITY_REVIEW_0.10.md) (seven findings, all fixed with tests). Dependencies are
audited monthly by a workflow. The app lock, the encrypted storage and the encrypted exports are newer. They had an internal
review by an AI model on 25 December 2026: five security findings and one upgrade fault, fixed before release. What has not been done: an outside review, and a penetration test. The
[brief for an outside reviewer](docs/SECURITY_REVIEW_BRIEF.md) says where to start.

## Supported versions

Only the latest release gets fixes.
