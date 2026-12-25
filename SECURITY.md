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
made and handed to devices. In particular: reaching the admin without the passcode, joining a room that is locked or
has a passcode, reading or changing someone else's chat or files, getting the server to run something or fetch
something it should not, and weakening the content security policy.

## What encryption protects

HTTPS delivers the web app. WSS protects signaling to the host. WebRTC data channels encrypt messages and files in transit between connected devices. The server still provides the application code and peer introductions, sees connection metadata and manages room membership. Trust the host and confirm recipients independently. Display names are self-selected. A trusted hostname simplifies HTTPS setup but does not establish who owns a device.

### Device verification in the source build

Each browser profile on an origin has an ECDSA P-256 signing key. A connection proof covers both profiles, the room, the WebRTC connection IDs and the DTLS certificate fingerprints. First contact remembers the public key. Compare all eight code groups independently before marking a device verified. A changed key blocks the link pending comparison. Removing a badge keeps the key pin.

Direct and group message signatures cover content, sender, room, conversation, message ID, sequence and message options. Relays need the original signature and a known author key. Delivery metadata and timestamps are outside this guarantee. The shield does not certify names, attachments, administrative actions, old messages or imported history. An untrusted host can replace the app itself.

### Encrypted local history

IndexedDB v7 uses AES-256-GCM with a fresh IV per write and record-specific authenticated data. Migration encrypts message bodies, formatting, stickers in messages, links, app payloads, drafts and chat previews. The browser holds non-exportable private and history keys in the same origin. Someone using the unlocked browser or running code on that origin can still read chats. This is not a separate password lock or protection against a compromised browser.

Routing metadata, names, timestamps, standalone notes, status posts, file contents, downloads and JSON exports are outside this protection. Protect exports separately. Clearing site data can permanently remove both keys and history.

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
audited monthly by a workflow. What has not been done: an outside review, and a penetration test.

## Supported versions

Only the latest release gets fixes.
