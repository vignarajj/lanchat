# What has been measured

Phase D of `ROADMAP_PRODUCTION.md`. Numbers from one Mac (15 cores, 24 GiB, macOS), headless Chrome,
server and every "person" on that Mac. Raw numbers are in `results/`.

## What can be said

- **The app allows 100 people in a room.**
- **90 copies of the app have been fully linked to each other** on one computer, and one group message
  reached all of them in 0.06 s.
- **One device has held live links to 99 others** (the others held one link each).
- **100 people on 100 real devices has not been tried.**

## Everyone linked to everyone (`node scripts/load-peers.mjs N`)

This one Mac holds all N × (N−1) link ends, so it gives out long before N devices would.

| People | All linked after the last join | One group message to all | Signaling frames per person | Refused |
|---|---|---|---|---|
| 30 | at once | 0.01 s | 59 | 0 |
| 60 | at once | 0.01 s | 119 | 0 |
| 70 | at once | 0.04 s | 139 | 0 |
| 80 | 5.7 s | 0.08 s | 159 | 0 |
| 90 (15 per Chrome) | 5.4 s | 0.06 s | 179 | 0 |
| 100 | not reached | | | |

The server allows 1,200 signaling frames per person in 10 s, so joining a full room is well inside it.

**At 100 the computer gave out before the app could be judged:** the Mac slowed past use after 90 had joined and the run
was stopped by its time limit. An earlier 90 run, with 25 people per Chrome, hung the same way with a load
average over 370 on 15 cores. The script now stops itself (`MAX_LOAD`, `MIN_FREE`, `RUN_SECONDS`).

## What one device carries in a full room (`ONE_DEVICE=1 node scripts/load-peers.mjs N`)

One person runs in a Chrome of their own and is linked to everyone; each of the others sees only that
person. This shows the cost to one device, not a whole room's traffic.

| People | Links on the device | Its whole Chrome | Page heap | Opening People | One group message to all |
|---|---|---|---|---|---|
| 30 | 29 | 0.76 GiB | 4.4 MiB | 33 ms | 0.01 s |
| 60 | 59 | 0.65 GiB | 4.7 MiB | 27 ms | 0.01 s |
| 100 | 99 | 0.57 GiB | 5.3 MiB | 31 ms | 0.02 s |

(The Chrome figure does not rise with the room; it varies from run to run by more than the links cost.)
This is desktop Chrome. A real phone is below.

### A Pixel 3 in a full room

16 December 2026: Pixel 3 (Android 15, Chrome 159) over Wi-Fi, linked to everyone; the others are
headless Chrome on one Mac, each linked to the phone only (a one-off script, not in the repository).

| People | Links on the phone | Opening People | Page heap | Phone's Chrome, all processes |
|---|---|---|---|---|
| 30 | 29 | 71 ms | 4.8 MiB | 302 MiB |
| 60 | 59 | 107 ms | 9.0 MiB | 338 MiB |
| 100 | 99 | 160 ms | 6.8 MiB | 325 MiB |

A group message from the phone reached all 99 others within 0.1 s; Chrome used 363 MiB after it (306 MiB
before anyone joined). Not measured: battery and heat, a long session at this size, and 100 separate devices
on the Wi-Fi.

## Long histories

A chat used to draw every message it held. Timed on a group with a seeded history, with the processor
slowed 4 times to stand in for a phone:

| Messages held | Open the chat, before | after | A new message appears, before | after |
|---|---|---|---|---|
| 200 | 0.11 s | 0.11 s | 1 ms | 3 ms |
| 1,000 | 0.42 s | 0.12 s | 71 ms | 1 ms |
| 5,000 | 2.4 s | 0.14 s | 2.1 s | 2 ms |

The chat now draws the newest 200 and loads earlier ones as you scroll up (or with "Show earlier
messages"); search still jumps to any message (`app/src/lib/history-window.ts`,
`e2e/tests/long-history.e2e.mjs`). Every message is still kept and held in memory.

## Half-hour soak (`node e2e/soak.mjs`)

Ten people, a group of all ten and a group of five, a message every 5 s (some about 27,000 characters),
the server killed or stopped three times for 20 s each while messages continued, and people reloading
their page now and then. At the end every member's stored messages are compared.

| | From source | Packaged release |
|---|---|---|
| Length | 32 min | 32 min |
| Messages to all ten, held by every member | 256 of 256 | 256 of 256 |
| Messages to the group of five | 128 of 128 | 128 of 128 |
| Long messages arriving whole | 16 of 16 | 16 of 16 |
| Failed sends | 0 | 0 |
| Server interruptions / page reloads | 3 / 7 | 3 / 7 |
| Link ends open at the end | 90 of 90, none left over | 90 of 90, none left over |
| Page heap, median early → late | 5.7 → 10.5 MiB | 5.7 → 10.1 MiB |
| Page elements at the end | 9,915, still rising | 8,003, level from minute 25 |

The source run was made **before** the long-history change and the packaged one **with** it, which is why
only the second levels off. Every message is still held in memory, so a much longer chat grows the heap
slowly; past 5,000 messages is not measured.

Three fixes (the link timeout, the storage notice and the file state, below) came after those two runs.
A further 8-minute run on the final package is in `results/soak-final.json`.

On 21 December 2026 a 30-minute run was made on the bundle downloaded from the 0.11.3 GitHub release: 240 of 240
messages to the group of ten and 120 of 120 to the group of five held by every member, 15 of 15 long messages whole,
no failed send, three server kills, seven reloads, 90 of 90 link ends open at the end, page heap 5.8 to 10.1 MiB
(`results/soak-0.11.3-public.json`).

Not in the soak: files, direct messages, pictures, real network drops, or more than ten people.

## What the runs and the walkthrough found

| Found | Fixed | How it is held |
|---|---|---|
| A long chat drew every message and took seconds to open on a slowed processor | Draws the newest 200 | `history-window.test.ts`, `long-history.e2e.mjs` |
| One link stayed on "Connecting…" until a reload (once in 15 joins; cause not found) | A link not open in 30 s is started again, waiting longer each time | `session.test.ts` |
| The storage notice was unreadable on a phone-width screen | Its buttons move below the text | `storage-notice.e2e.mjs` |
| A group file already received turned "interrupted", without Save, when its sender reloaded (there since group files were added) | Only transfers still under way are touched | `groups.test.ts` |

A file already marked that way by an earlier build keeps the mark.

The walkthrough was in ego lite (two people) and the desktop app's browser (the third), on the packaged
release: joining, admin, direct and group chat, a long message, group files, sending to people, the
picker, scrolling and searching a long history, a phone-width screen, the light theme, a status,
developer tools, export and leaving. Sending a sticker, deleting a room, moving to another device and
importing were not repeated by hand.

## Not measured

- A room of 100 real devices; Wi-Fi with many stations; battery and heat.
- 100 people all reconnecting at once after a server restart (unit tests cover the signaling allowance).
- Large group files at size.
- A soak longer than 32 minutes; a history over 5,000 messages.
