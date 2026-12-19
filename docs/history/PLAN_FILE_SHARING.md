# Plan: file sharing between people on the network

## 1. Goal

Make sending files in LAN Chat as direct as a LAN file-drop tool: pick people,
pick files, and each receiver sees what is coming and accepts or declines.
Nothing is ever received without that confirmation. Phones are limited to
100 MB per file. Computers have no fixed limit.

## 2. Feasibility

- Overall: **High** for phones and computers up to a few hundred MB; **Medium**
  for multi-gigabyte files, which depend on the browser's storage allowance,
  disk speed and the tab staying open.
- Blockers found: none. The server's policy already allows same-origin workers
  (`script-src 'self'`, no `worker-src`), and the app is served over HTTPS,
  which private on-disk storage (OPFS) requires.
- Confidence: about 85%. Not verifiable here: behaviour on real iPhones and
  Android phones.
- Recommendation: proceed.

"No limit" means no limit set by the app. The browser still caps what one site
may store (Chrome, Edge and Safari: roughly 60% of the disk; Firefox: the smaller
of 10% of the disk and 10 GiB unless the site is granted persistent storage).

## 3. What exists today

| Fact | Where |
|---|---|
| 25 MiB cap, one outgoing and one incoming transfer per tab | `app/src/lib/wire.ts`, `files.ts` |
| Sender reads the whole file to hash it before offering | `files.ts` `sendFile` |
| Receiver holds every chunk in memory, then hashes the whole blob | `files.ts` `handleChunk`, `handleEnd` |
| Finished blobs are stored in IndexedDB | `idb-storage.ts` |
| Receiver already accepts or declines each file; offers expire in 60 s | `files.ts`, `FileOfferCard.svelte` |
| Group files are a separate path relayed by the host | `group-files.ts` |
| The size cap and offer check are shared by direct and group files | `wire.ts` `validOfferShape` |
| History import drops file records over 25 MiB or without a hash | `history.ts` `cleanFile` |

Build and test: pnpm, `pnpm test` (Vitest), `pnpm typecheck`,
`pnpm --filter @lanchat/app check` and `build`.

## 4. Assumptions

- All people load the app from the same server, so a stale tab only needs a
  refresh. Older tabs decline new offers cleanly.
- The new features are person to person. "Send to several people" is several
  direct transfers. **Group chat attachments are unchanged** (25 MiB).
- Tablets count as phones.
- "100 MB" is 100 MiB, matching the units the app shows.

Out of scope: talking to the LocalSend app, resuming a broken transfer,
transfers while a phone is locked, a device list without a room code, sending
folders.

## 5. Open questions

None block the work.

## 6. Risks

| Risk | Likelihood / impact | Mitigation | Detected by |
|---|---|---|---|
| Receiver memory grows when the disk is slower than the network | Medium / High | Sender waits for progress acknowledgments (16 MiB window) | Unit test of the window |
| Large files copied into IndexedDB as well | High if missed / High | Only files up to 25 MiB keep a stored blob | Unit tests on both ends |
| Files left on disk after a chat is cleared or a message disappears | Medium / High (privacy) | One sweep removes any disk file without a live record | Unit test of the sweep |
| Existing small-file behaviour regresses | Medium / High | Small files keep the same storage and preview path | Existing file tests stay green |
| Browser storage allowance too small for the file | Medium / Medium | Check free allowance before accepting; say why | Unit test with a small allowance |
| Phone browser suspends the tab mid-transfer | High / Medium | Warn before leaving; transfer shows as interrupted with Send again | Manual |

## 7. Approaches

1. **Stream large files through private disk storage** (chosen). Chunks are
   written as they arrive and hashed in 4 MiB segments. Works in current Chrome,
   Edge, Firefox and Safari using a worker. Effort: M.
2. Write straight into a folder the person picks (`showSaveFilePicker`). Saves
   one copy on disk, but desktop Chrome and Edge only, so it would be a second
   path to maintain. Not now.
3. Raise the cap and keep files in memory. Smallest change; fails for large
   files. Rejected.

## 8. Trade-off

A large received file takes disk space twice for a while: once inside the
browser and once when saved to the person's folder. The Files list offers
Remove to reclaim the first copy.

## 9. Phases

Each phase is one commit and can be reverted on its own (later phases depend on
earlier ones).

### Phase 1: Transfer without holding the file in memory

- 1.1 `lib/digest.ts`: segmented SHA-256 (4 MiB segments; the result is the
  SHA-256 of the segment digests). No new dependency.
- 1.2 Sender: no hashing before the offer; digest computed while sending and
  carried by `file-end`. `file-offer` drops `sha256`; a record has an empty
  hash until the transfer ends, and history import accepts that for direct
  files.
- 1.3 Receiver: writes chunks into a sink (in memory for now) and digests them
  as they arrive.
- 1.4 Flow control: receiver sends `file-progress` every 4 MiB; sender pauses
  when more than 16 MiB is unacknowledged.
- Not yet: any limit change, any UI change.
- Success: existing behaviour unchanged for the person; tests green.
- Tests: digest equals across chunk sizes; corrupted chunk fails; sender pauses
  and resumes at the window.

### Phase 2: Large files on disk and per-device limits

- 2.1 `lib/device.ts`: phone or computer.
- 2.2 `lib/file-store.ts` and `file-store.worker.ts`: write, read, remove and
  list files in private disk storage. Memory implementation for tests.
- 2.3 Receiver: files over 25 MiB go to disk; the record is marked
  `onDisk: true`. Files up to 25 MiB behave as today. The disk file is closed
  before completion is acknowledged.
- 2.4 Direct and group caps become separate, so group files stay at 25 MiB.
  History import accepts direct file records of any size. Limits: phone 100 MiB; computer none; computer without disk storage
  100 MiB. A receiver declines what it cannot take, with the reason (too large
  for this phone, not enough space).
- 2.5 Sender keeps no stored copy over 25 MiB.
- 2.6 Save reads from disk. Sweep removes disk files whose record is gone or
  dead: at start, and after clearing a chat, clearing all and expiry.
- 2.7 Warn before leaving the page while a transfer runs.
- Not yet: batches.
- Success: a 300 MB file arrives intact between two computers; a phone refuses
  101 MiB.
- Tests: limits table; group offer still refused above 25 MiB; history
  round trip with a large record; sweep; record flags. The disk worker cannot
  run under Vitest, so it is checked in a real browser with a large file.
- Docs: user guide, protocol notes.

### Phase 3: Several files, one confirmation

- 3.1 Frames `file-batch` (names, sizes, types) and `file-batch-reply`
  (accepted ids, refused ids with reasons).
- 3.2 Receiver confirms once. Only files named in an accepted batch, matching
  name and size, are taken without a further prompt, each only once. Anything
  else prompts as today.
- 3.3 Sender sends the accepted files one after another; a declined or expired
  batch sends nothing.
- 3.4 One active transfer per person in each direction, instead of one per tab,
  so several people can be served at once.
- 3.5 Offers wait 5 minutes instead of 60 seconds.
- Not yet: new screens (the existing prompt lists the batch).
- Success: pick three files, receiver accepts once, all three arrive.
- Tests: accept, decline, partial refusal, a file not in the manifest, size
  mismatch, sender disconnect, two receivers at once.

### Phase 4: Choosing what to send and to whom

- 4.1 Send files button beside each person in People.
- 4.2 Send sheet: chosen files with sizes, remove one, choose one or more
  connected people, Send.
- 4.3 Chat attach takes several files; drag and drop onto a chat or a person;
  paste an image or file into a chat. Direct chats only for batches; group
  chats keep one file at a time.
- Success: send two files to two people from People in one go.
- Tests: selection rules; browser check.

### Phase 5: Confirmation and alerts

- 5.1 Confirmation card: sender, every file name and size, total, time left,
  Accept and Decline; refused files shown with the reason.
- 5.2 When the app is in the background: tab title shows the waiting offer; a
  browser notification on computers if allowed in Settings.
- Success: a waiting offer is noticeable from another tab.
- Tests: countdown formatting; browser check.

### Phase 6: Files list

- 6.1 A Files view: everything sent and received, newest first, with person,
  size, state, Save and Remove.
- Success: a received large file can be saved later and removed.
- Tests: `listAllFiles` in both storage implementations; browser check.
- Docs: user guide.

### Phase 7: Interface polish

- One design pass over phases 3 to 6 at phone and desktop widths, in both
  themes.

Sequence: 1 → 2 → 3 → 4 → 5 → 6 → 7.

## Interface brief (phases 3 to 7)

An operating screen inside the existing black and white system; colour only for
state. Assumed rather than asked, since the plan was approved to run through.

- **One way to send.** "Send files" appears beside a person, on the chat attach
  button and on drop or paste. Picking more than one file or person always goes
  through the same sheet: files first (name, size, remove), then connected
  people with their status dot, then one button that says what will happen
  ("Send 3 files to 2 people").
- **The incoming offer is the one moment that must not be missed.** Sender,
  file count and total first; names and sizes below (scrolls after four); time
  left as text and a thin bar; Decline and Accept the same size, Accept filled.
  Files that cannot be taken are listed with the reason.
- **Files** is its own tab between People and Settings: newest first, grouped by
  day, one row per file with person, size, time, state, Save and Remove.
- States to cover: nobody connected, too large, not enough space, declined,
  expired, interrupted, in progress, empty list.
- Phone: sheet from the bottom, 44 px targets. Keyboard: the sheet traps focus,
  Escape closes it. No new decorative motion.

## Release and rollback

All phases change the app only: no server change and no restart. Rebuilding the
app is the release; open tabs pick it up on refresh. To roll back, revert the
phase commits from the newest and rebuild. A stored record with fields an older
build does not know is still readable by it.

## 10. Status

| Phase | Work item | Status | Tests | Docs | Commit | Notes |
|---|---|---|---|---|---|---|
| 1 | Streaming transfer | Done | Yes | Yes | Yes | Older tabs must refresh to receive files |
| 2 | Disk storage and limits | Done | Yes | Yes | Yes | Browser check: 300 MiB in 13 s, hash matched; phone refused 101 MiB |
| 3 | Batches | Done | Yes | Yes | Yes | Group offers still wait 60 s |
| 4 | Send flow | Done | Yes | Yes | Yes | Browser check: 3 files to 2 people, drop, paste, remove, decline |
| 5 | Confirmation and alerts | Done | Yes | Yes | Yes | Notification checked with a stand-in, not a real OS notification |
| 6 | Files list | Done | Yes | Yes | Yes | Browser check: list, Save, Remove, large file deleted from disk |
| 7 | Polish | Done | Yes | Yes | Yes | Phone (320, 360 px) and desktop, light and dark; real phones not tried |

## 11. Done when

Tests, type checks and build pass; two browsers exchange several files after one
confirmation, including one over 100 MB between computers; a phone-sized
profile refuses files over 100 MiB; clearing a chat leaves nothing on disk; the
user guide matches; nothing is pushed.
