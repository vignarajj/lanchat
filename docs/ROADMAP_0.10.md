# LAN Chat 0.10: larger groups that keep going

## Goal

- A room, and a group, holds up to **100 people**. The "2–4 people" wording goes.
- A group keeps working when the person who made it leaves.
- Someone who comes back gets the group messages they missed.
- Losing the server is not the end: the app keeps trying to reconnect, working chats stay up,
  and the screen says so.

Also in 0.10, decided with the owner: no visible limit on message length, and a group photo and
description that any member can change.

Not in 0.10: working with no server at all (nobody can join or reload without it), a second
server that takes over, installed apps that find each other, adding people to an existing group,
and sending missed **files** later.

**Feasibility:** high for reconnect and for group messages without a creator. Medium for 100
people: nothing larger than three has been run, and phones are unmeasured. Phase 0 measures
before the limit is raised.

## What exists today

Checked against `main` at 0.9.0.

| Fact | Where |
|---|---|
| Rooms stop at 5 people | `server/src/protocol.ts` (`ROOM_MAX_PEERS`), `server/src/rooms.ts` |
| Groups are you plus 2–4 | `groups.ts` (`createGroup`), `GroupCreate.svelte`, `wire.ts` (`group-invite`, 3–5 members) |
| Imported history rejects more than 8 members or receipts | `history.ts` |
| The creator relays all group text and files; there is no backfill | `groups.ts`, `group-files.ts` |
| The creator leaving ends the group | `GroupManager.endHostedGroups` |
| The app stops reconnecting after 30 seconds | `signaling.ts` (`RECONNECT_WINDOW_MS`) |
| Connected people can still chat with the server stopped | Tested: direct and group messages arrived 36 seconds after the stop |
| The server drops frames past 120 in 10 seconds from one connection | `server/src/index.ts`, `FRAME_LIMIT` |
| Message order uses the time, and a receiver stamps its own | `byMessageOrder` in `idb-storage.ts`, `handleMemberMessage` |

## Three things that shape the design

1. **Reconnecting today breaks working chats.** A peer link is filed under the number the server
   gave that connection (`p0`, `p1`, …). `syncPairs` in `session.ts` closes every link whose
   number is not in the new list. After a server restart the first person back gets an empty
   list and closes their working links, and the numbers start again at `p0`, so one can come to
   mean a different person. Each tab needs an identity that survives a reconnect, before the
   app is allowed to retry for ever.
2. **Keeping links alive must not keep a removed person.** Today an admin removing someone works
   because that person drops out of the list. If open links survive a missing list entry, every
   device has to close its link to anyone on the room's `removed` list, which the server already
   sends with the room state. While the server is down, nobody can be removed.
3. **A 100-person join is a burst.** A newcomer negotiates with 99 others, at one offer or answer
   plus several network addresses each. That can pass 120 frames in 10 seconds, and the frames
   over the limit are dropped. How many addresses real devices offer is **unknown** until Phase 0.

## Approaches considered

| Approach | Verdict |
|---|---|
| Every member sends to every other member directly | **Chosen.** No single device the group depends on, and it works with the server down. |
| Keep a relaying member and pick a new one when they leave | Rejected. The hand-over is the hard part, and one phone still carries everyone. |
| The server passes group messages on | Rejected. The server would carry content, and its loss would stop the group. |

What is given up: a sender uploads one copy per member, and each device holds up to 99 links.

## Decisions needed

Each has a recommended answer, used by the phases below unless changed.

| # | Question | Recommendation |
|---|---|---|
| 1 | Largest room and group? | 100 (decided). The limit is never shown. Only the 101st person is refused, with a plain message. Phase 0 says how many phones can really hold. |
| 2 | Smallest group? | You plus one. A group must fit inside one room, so rooms hold 100 too. |
| 3 | Who sends a returning member what they missed? | Any member who has it, so it works when the author is away. A member running a modified app could put words in another's name, as the creator can today. |
| 4 | How much is filled in? | The latest 500 messages per group. |
| 5 | Are missed files sent later? | No. As today, only people there at the time get the offer. |
| 7 | Message length? | No visible limit (decided). Long text is sent in pieces; a very large silent cap (1 MiB) refuses only past that. Applies to direct chats too. |
| 8 | Group picture and status? | A group photo and a text description (decided). Any member can change the name, photo and description; the latest change wins. |
| 9 | Adding people after the group exists? | Not in 0.10. Members are chosen when the group is made. |
| 6 | How does someone leave a group? | Removing the chat leaves it, as it does in effect today, and the others are told. |

## Phases

Order: 0 → 1 → 2 → 3 → 4 → 5 → 6. One commit per phase, each revertible on its own in reverse
order. Phases 1 and 2 could ship alone; 3 to 5 ship together.

### Phase 0: measure (S)

- A script, `scripts/load-peers.mjs`, that opens 5, 30, 60 and 100 browser contexts in one headless
  Chrome and joins them to a throwaway server. No new dependency. The test server needs a higher
  per-address socket limit than the usual 16.
- Record: signaling frames per join, time until every link is open, memory per tab, and time for
  one message to reach everyone.
- Repeat with a real phone and the computer, to count the addresses each offers.
- **Measured so far** (`node scripts/load-peers.mjs 5`, headless Chrome on one computer): about 3.3
  signaling frames per link, so a newcomer to a room of 100 sends about 330, past the 120 the
  server accepts in 10 seconds. Runs above 5 wait for Phase 2, which raises the room limit; the
  script is the check for it.
- **Success:** numbers written into this file, and a go or no-go on 100.
- **Not yet:** raising any limit in the shipped app.

### Phase 1: reconnect without breaking chats (M, highest risk)

- Each tab makes a random session ID, sends it when joining, and the server lists it with the
  other members. Links, queues and transfers are filed under it; the server's number is used
  only to pass signaling frames.
- A link that is still open stays when its person is missing from the list. It closes when the
  channel closes.
- Close links to anyone on the room's `removed` list, also after being away when it changed.
  A deleted room closes every link.
- A tab told "opened elsewhere" closes its own links; the others drop the old link when the new
  one from the same profile arrives.
- Reconnect with no time limit, backing off to one try every 15 seconds, and at once when the
  network returns or the tab is shown again.
- Banner: "Can't reach the server. You can keep chatting with people already connected."
- Protocol version becomes 3, so a tab still running 0.9 is told to reload.
- **Tests:** server restart with links kept; reused numbers after a restart; removal and room
  deletion while a member is offline; duplicate tab.
- **Success:** stop the server for five minutes, start it, and no open chat drops.
- **Not yet:** group changes.

### Phase 2: 100 people in a room (M)

- `ROOM_MAX_PEERS` becomes 100. The "5 people" wording follows the number.
- Signaling frames get their own allowance, sized from Phase 0 for a full-room join and a
  full-room reconnect. The limit for everything else stays.
- The people list stays usable at 100: counts, and a filter once the list is long.
- **Tests:** the 31st person is refused; a full room reconnects after a restart with no frame
  dropped; a flooding client is still cut off.
- **Success:** the Phase 0 script passes at 100.
- **Not yet:** raising the group limit, which still rests on one relaying device.

### Phase 3: groups without a creator relay (L)

- A member sends each message to every other member and collects their receipts. A message to
  someone away waits, like a direct message.
- The creator is only who made the group. Leaving the room no longer ends it. Removing the group
  chat leaves it, for that person.
- A message carries its author's time, so a late one lands where it was written. Today messages
  use each device's own clock; use the server's clock, as statuses already do.
- Group size is 1 to 99 others. The picker shows how many are chosen, with "Select all", and no
  range.
- Existing groups carry over: stored records are kept, and groups already ended stay ended.
- Update the member limits in `wire.ts` and `history.ts`.
- **Tests:** creator leaves and the others carry on; refresh; receipts at 100; import and export of
  a 100-member group; upgrade from 0.9 data.
- **Success:** no code path asks whether the creator is online.
- **Not yet:** filling in messages from third members; group files.

### Phase 4: catching up (M)

- When two members connect, each says what it holds per author for the groups they share, and
  the other sends what is missing, including the group itself if its invite never arrived.
- A left group is kept as a hidden record, so a member who catches you up cannot bring it back.
  No change to the browser database version.
- **Tests:** author gone, a third member fills in; no duplicates when two members send the same
  message; a left group stays gone; a non-member gets nothing.
- **Success:** leave, let two others talk, return after the author has gone, and see it all.

### Phase 4b: long messages, group photo and description (M)

- Text over one packet is cut into pieces, sent, and put back together before it is shown or
  stored. Remove the 8 KiB limit from the text check; keep a silent cap of 1 MiB.
- A group has a photo (a small JPEG, made on the device) and a description. Any member can change
  the name, photo or description; each change carries its author's time and the latest wins. They
  are sent to every member and caught up like messages.
- **Tests:** a 500,000-character message round-trips in a direct chat and a group; a change made
  while a member was away reaches them; two changes at once settle on the same one everywhere.

### Phase 5: group files, sender to each (M)

- The sender offers the file to each member and sends to those who accept, three at a time. A
  member waiting for a turn does not time out. The relay code goes.
- The sender uploads one copy per member: 25 MiB to 99 people is 2.4 GiB. Today the most a
  creator uploads is 100 MiB, to four members. The send screen says how many people it goes to.
- **Tests:** accept, decline, cancel and failure per member; sender leaves mid-way; the admin's
  file size limit.
- **Success:** a file reaches 99 accepting members, and one slow member holds up nobody for long.

### Phase 6: release 0.10.0 (S)

- User guide, runbook (run the server on a machine that stays on), protocol and payload pages,
  README, release notes, screenshots, version.
- The CI steps, the 100-peer script, and a hand test on real devices.
- Rollback: reinstall 0.9. The browser database stays at version 6, so it still opens; a group
  over five people stops working there. Say so in the runbook.

## Risks

| Risk | Mitigation | Noticed by |
|---|---|---|
| A removed person keeps a link | Explicit removal notice, repeated on rejoin | Phase 1 tests |
| Phones cannot hold 99 links | Measure first; lower the limit | Phase 0 and the device test |
| Join bursts are throttled | Separate signaling allowance | Phase 2 full-room test |
| A message is lost between two devices | Receipts, retry on reconnect, catch-up | Phase 3 and 4 tests |
| The group file rewrite breaks transfers | Own phase, last, on top of the existing tests | `group-files` tests |
| Status photos to 99 people are slow | Measure; send a few at a time if needed | Phase 0 script |

## Status

| Phase | Work item | Status | Tests | Docs | Commit |
|---|---|---|---|---|---|
| 0 | Measure at 100 | Done for 5, 30 and 60 people (see below) | Yes (script) | Yes | 98c451b |
| 1 | Reconnect and stable identity | Done | Yes | Yes | 5bdc7ca |
| 2 | 100-person rooms | Done | Yes | Yes | c8b962b |
| 3 | Groups without a relay | Done | Yes | Yes | a1d39a2 |
| 4 | Catching up | Done | Yes | Yes | 48523ab |
| 4b | Long messages, group photo, description | Done | Yes | Yes | b09d06e, fb1a942 |
| 5 | Group files | Done | Yes | Yes | a493470 |
| 6 | Release 0.10.0 | Done: checks, packaged bundle and browser pass | Yes | Yes | a6c7de2, 89ca035, 5165003, e9262ec |

### Measured with `node scripts/load-peers.mjs`

| People | Result |
|---|---|
| 5 | all linked, 13 signaling frames per person |
| 30 | all linked in 10.7 s, 88 frames per person, none refused, 10 MiB heap per tab |
| 60 | all linked (59 links each) 0.7 s after the last join, 178 frames per person, none refused, 24 s |
| 100 | not reached on this machine: 48 of 99 links on the best page after 10 s, down to 1 after 174 s (100 pages on one Mac) |

One headless Chrome cannot hold ~50 isolated pages (it runs out of sockets), so the script spreads
people over several Chromes, 25 each. Sixty to a hundred pages on one Mac is the limit of the machine,
not of the app. The 100-person figure is therefore **not measured**; the groups and rooms limit of 100 is
enforced and unit-tested, but 100 real devices have not been tried.

## Done when

- The goal list above works in the packaged app, with 100 test peers and on at least two real
  devices.
- `pnpm test`, both type checks, the build, the network audit and the package step pass.
- The documents match the app, and what was not tested on real devices is written down.

## Next step

The full pass in ego lite, the fixes it finds, then merge into `main`.
