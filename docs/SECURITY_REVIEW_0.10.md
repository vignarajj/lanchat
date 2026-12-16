# Security review of 0.10 (changes since 0.9.0)

Scope: every group frame handler (`group-msg`, `group-ack`, `group-system`, `group-have`, `group-info`,
`group-invite`, group file frames, pieces) in `app/src/lib/groups.ts`, `group-files.ts`, `pieces.ts`,
`wire.ts`; the hello handling in `messaging.ts`; the server (rate limits, admin attempts, headers, the
100-person room cap); the scripts added since 0.9 (certificates, service, backup). Method: reading the
code against forged authors, oversized or repeated frames, memory growth and replays, then a test for each
attack. The `/security-review` skill was also run over the range `a73640e..HEAD` and the uncommitted work.

## Fixed (each has a test that fails without the fix)

| # | Finding | Fix |
|---|---|---|
| 1 | One member could send a group frame whose counter (`relaySeq`, `seq`) was `Number.MAX_SAFE_INTEGER`. Everyone took it as their own counter, the next message they sent was one past the safe range, every receiver refused it, and nobody who saw the frame could ever write in that group again. | Counters past `GROUP_SEQ_MAX` (a billion) are refused for messages, acknowledgements and system frames (`wire.ts`). |
| 2 | A `group-info` frame dated far ahead won against every later change, so the group's name, picture and description split between people who saw it and people who did not. | A change dated more than 5 minutes ahead of our own clock is ignored (`groups.ts`, `INFO_CLOCK_SKEW_MS`). |
| 3 | Any person in the room could start an unlimited number of groups for us with forged invitations, filling the list and the browser's storage. | At most 10 new groups from one person in 10 minutes (`INVITES_PER_WINDOW`); groups we already have are unaffected. |
| 4 | Long messages in pieces were limited to 8 open messages per claimed author, and one connection can claim any member as the author, so one member could make a browser hold 100 times that (hundreds of megabytes). | Open pieces are counted per connection, with 64 open in all (`pieces.ts`). |
| 5 | An author could repeat an old file id and replace the stored record of a file we had already received with an empty one; and could leave any number of offers waiting. | An offer for an id already stored is ignored; at most 20 unanswered offers per author, counted before anything is awaited so a burst cannot pass the count together (`group-files.ts`). |
| 6 | `gen-certs.sh` made an authority with no limit on the names it may vouch for, and every device is asked to trust it. Anyone who got `ca-key.pem` (it is in every backup) could impersonate any website to every such device. | A new authority may only vouch for localhost, `.local`, private address ranges and this computer's own addresses at the time (`nameConstraints`). Checked: the server certificate verifies; a certificate for `www.example.com` signed by the same key is refused (`permitted subtree violation`). **An authority you already have is not changed.** To get the constraint, delete `certs/ca.pem`, `ca-key.pem`, `cert.pem` and `key.pem`, run `pnpm gen:certs`, and install the new `ca.pem` on every device again. |

7. A backup archive holding a symbolic link under one of its five allowed names was followed on restore (a read of, or write to, another file). `backup.mjs` now refuses anything but plain files; the self-test covers it (13 checks).

Also added: `Cross-Origin-Opener-Policy: same-origin` and a `Permissions-Policy` that turns off camera,
microphone, location, payment, USB, serial and Bluetooth (the app uses none). CSP is unchanged.

## Read and found sound

- Relay binding: every group and file frame must name the connection it arrived on (`via`); a frame
  naming someone else is dropped. Group frames are only listened to from members. Acknowledgements and
  typing frames must come from the person they speak for. A leave must be said by the one leaving.
- File transfers: chunks are tied to the connection that offered the file, must arrive in order and at
  exactly the promised length, and nothing is received before the person accepts.
- Server: frames over 64 KiB close the socket; data frames are throttled per connection (120 per 10 s,
  1200 for signaling relays) and repeat offenders are closed; 16 sockets per address; 5 wrong room
  passcodes per minute per address and room; admin passcode with scrypt, per-address and overall lockout;
  the 101st person in a room is refused (tests in `join-requests.test.ts` and `discovery.test.ts`);
  `/lanchat.crt` serves only certificate blocks, never a key; static responses carry nosniff, no-referrer
  and frame denial.
- Scripts: a backup archive is refused if it holds anything but the five known files; names are checked
  before unpacking, and the checksums, key and signature before restoring; a restore waits for the server
  to stop.

## Accepted risks, with the reason

1. **A member can write a message in another member's name.** Messages are passed on by members who hold
   them (that is how someone who was away catches up), and nothing in protocol v3 signs a message. Fixing
   it needs per-person keys and a new protocol version. The people in a room are present together and the
   admin can remove one; a message sent to everyone in the name of a person who is online and watching the
   chat is noticed.
2. **A member can say that another member left (`group-have`).** Same cause: leaving is passed on so a
   returning device learns of it. The person is dropped from others' delivery lists only; they keep their
   own chat. Same fix, same reason.
3. **A member can send messages, group changes or file offers as fast as the connection allows.** The
   server throttles signaling, not what goes over a channel between two browsers. The remedy is the
   admin's Remove; a per-peer rate limit would also slow the catch-up of someone returning after a long
   absence, so it is not added without a measurement (Phase D).
