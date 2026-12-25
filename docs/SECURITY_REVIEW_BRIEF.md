# Brief for an outside security reviewer

**Status: not started.** The project's own reviews are not a substitute for this one. When it is done, record the
reviewer, the commit, the dates and every finding here.

## What it is

LAN Chat is a browser chat for a trusted local network. A small Node server hands out the app, manages rooms and
introduces browsers. Messages and files then go directly between browsers over WebRTC. History stays in each browser.
Read [SECURITY.md](../SECURITY.md) first: it says what is promised and what is not.

## Set it up

You need Node.js 26 or newer, pnpm and Chrome.

```sh
pnpm install
pnpm gen:certs
pnpm --filter @lanchat/app build
pnpm start
```

Open `/admin` to set a passcode and create a room. `pnpm check` runs the unit tests, and `pnpm e2e` the browser tests.

## Who might attack

| Attacker | What they must not be able to do |
| --- | --- |
| Someone on the network, not in the room | Join a locked or passcode room, reach the admin, read traffic |
| A member of the room | Speak as someone else, read chats they are not in, run code in another person's page, exhaust another browser |
| Someone at a browser whose app is locked | Read messages, files or notes, or sign as that person |
| Someone holding an encrypted export | Read it without the passphrase, or change it unnoticed |
| A website, link or file sent in a chat | Run in the app's origin, or make the server fetch from the private network |

Out of scope: a dishonest host (it supplies the app), a compromised browser or computer, and a person using an unlocked app.

## Where to look, in this order

The first three rows are new. On 25 December 2026 an AI model reviewed the first two by reading the code. That is not an
outside review. It found, and the project then fixed: a lock that the browser's "Leave site?" question could call off, large
files left readable after an upgrade, readable group descriptions and pictures, an admin sign-in and a pinned announcement left in
the tab, and an upgrade that one damaged file could block. It asked for a check of Back and forward, now in
`e2e/tests/app-lock.e2e.mjs`.

| Area | Files | Questions |
| --- | --- | --- |
| Storage encryption and app lock | `app/src/lib/history-vault.ts`, `passphrase.ts`, `file-store-sealed.ts`, `app-lock.ts`, `LockScreen.svelte` | Is a nonce ever reused under one key? Can a sealed record be swapped for another? Is anything readable written while locked, or left after the upgrade? Can the lock be avoided with a second tab, back and forward, or a restored session? |
| Encrypted exports | `backup-crypto.ts`, import in `session.ts` and `notes-db.ts` | Hostile files, cost limits on key derivation, passphrase guessing |
| Device identity | `device-identity.ts`, `messaging.ts`, `groups.ts` | Is the proof bound to the connection? Replay, relays, key change, first contact |
| Frames from other people | `wire.ts`, `pieces.ts`, `files.ts`, `group-files.ts` | Forged authors, oversize, floods, memory |
| Showing content | `markdown`, link, sticker and preview code in `app/src/lib/` | Script injection, content security policy |
| Server | `server/` | Admin sign-in, rate limits, link previews reaching private addresses, static files |
| Certificates and scripts | `scripts/gen-certs.sh`, `backup.mjs`, `service.sh`, `check-hostname.mjs` | Limits on the local authority, key file permissions, restoring a hostile archive |

## Known limits

These are accepted and listed in [SECURITY.md](../SECURITY.md#what-this-does-not-protect) and
[RELEASE_READINESS.md](RELEASE_READINESS.md). A better idea for any of them is welcome.

## What to send back

For each finding: what an attacker gains, the steps, the affected file, and how serious you judge it. Report privately
as described in [SECURITY.md](../SECURITY.md#reporting-a-problem). Please also say what you did **not** look at.

## Result

| Reviewer | Commit | Dates | Findings | Fixed in |
| --- | --- | --- | --- | --- |
| None yet | | | | |
