# Phase 4 report — small creator-hosted groups

Scope source: the original MVP plan (a Word document, no longer in the repository) §9 (4.1–4.4).
Status: **Complete — 5-peer acceptance PASS** (Mac + Pixel 3 + three
additional browser profiles, 2026-12-04). Evidence:
`results/phase4-device-acceptance.json`, `docs/payload-events.md`. Tracker:
`docs/history/PLAN_STATUS.md`.

## 1. Delivered

**4.1 membership and creation**
- Groups are created from 2–4 other online room peers; the creator is the
  relay host and is auto-included. Capacity is 3–5 including the host.
- Immutable membership snapshot (profile id, nick, avatar) is persisted in a
  new IndexedDB `groups` store (schema v3). No post-creation additions and no
  history backfill.
- Group ids are `grp:<uuid>`; direct conversation ids cannot collide.

**4.2 relay text, acks, typing, system events**
- Member text travels author → host → members over the existing pairwise
  DataChannels; the signaling server never sees it.
- Host assigns a relay sequence, deduplicates retries, and forwards acks.
  Authors see per-recipient delivery; a host receipt is never presented as
  delivery to everyone.
- Host and member copies track receipts independently. Duplicate ids are
  re-acked; relay retries reuse the original relay sequence.
- Typing is relayed ephemerally and never persisted.
- Host emits `created`, `member-left` and `group-ended` system events once
  per lifecycle transition.

**4.3 group file fanout**
- Offer/accept/decline/complete flow through the host with per-recipient
  state. Declined or offline members receive no file bytes.
- Host keeps a bounded 4 MiB queue per recipient; a slow recipient is failed
  independently without blocking other recipients or group text.
- File chunks use the Phase 3 framing/integrity rules (16 KiB, 25 MiB,
  SHA-256). Host relay does not persist bytes unless it is also an accepting
  recipient.
- Per-recipient send buffering is capped at 128 KiB so text/control frames
  do not queue behind a large file burst.

**4.4 host lifecycle**
- Intentional host leave sends `group-ended` before closing channels.
- Host reload/abrupt loss marks the group unavailable on members; no host
  election or migration. A nonhost reconnect reactivates the group only if
  the host session is still live; no gap replay.
- Member departure produces one host-generated `member-left` event per
  disconnect; membership remains an immutable snapshot.
- Group history, drafts and file records remain readable after the group
  ends. Clearing a group removes its local records only.

## 2. Verification

- `pnpm test`: **102/102** across 11 files. New coverage: group creation
  bounds, 3-peer relay of 100 messages per peer with unique host sequencing
  and no duplicates, per-recipient delivery, host loss/return, intentional
  end, ephemeral typing, outsider/forged payloads, host- and member-authored
  file fanout, decline independence, slow-recipient isolation, and group
  export/clear.
- `pnpm typecheck` clean; `svelte-check` 0/0; `vite build` succeeds.
- Headless UI smoke: People → New group → select two peers → create → send
  message; both invitees received it.
- Real 5-peer acceptance (room `GRP234`): Mac + Pixel 3 + three additional
  headless Chrome profiles:
  - 5 peers × 100 numbered group messages: every peer saw 500 unique
    messages and 500 unique relay sequences (1–500), 0 failed, 100/100 own
    messages delivered to all recipients;
  - host → four recipients 25 MiB: all four completed with matching
    SHA-256 and 25 MiB stored;
  - 20 chat probes launched during the fanout: p95 **192 ms**, max 193 ms,
    all delivered;
  - abrupt host reload: every member marked the group `unavailable`
    (218 ms on the Pixel; ≤1 ms on the headless peers).

## 3. Not run / pending

- Five physical devices were not available; the five peers were the Mac,
  the Pixel 3, and three headless Chrome profiles on the Mac.
- Keyboard-only/responsive visual matrices, long soak, packaging and
  rollback rehearsal remain Phase 6 work.
- No host election, membership editing, group admin, channels, larger
  groups, or server payload relay was added.