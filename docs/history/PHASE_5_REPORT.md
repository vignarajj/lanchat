# Phase 5 report — room-scoped photo statuses

Scope source: the original MVP plan (a Word document, no longer in the repository) §9 (5.1–5.3).
Status: **Complete — real-device acceptance PASS** (Mac + Pixel 3 + late
joiner, 2026-12-04). Evidence: `results/phase5-device-acceptance.json`,
`docs/payload-events.md`. Tracker: `docs/history/PLAN_STATUS.md`.

## 1. Delivered

**5.1 capture, compression and replacement**
- JPEG/PNG picker only; ≤5 MiB input and ≤20 megapixels. Decoding and
  re-encoding through canvas strips metadata. Output is JPEG bounded to
  ≤1 MiB, with dimension/quality fallback.
- Optional caption ≤120 characters, validated before broadcast.
- One active status per peer; a new post replaces the previous one cleanly.
- Local preview before publishing; no camera capture, no text-only stories.

**5.2 transport, time and late join**
- Statuses travel directly to connected peers in the current room over the
  existing DataChannels; no server payload path and no gossip of other
  peers' copies.
- Frames carry server-relative publish/expiry times. The signaling `joined`
  response now includes `serverTime` (additive to protocol v1) so all peers
  share one clock reference.
- Expiry is 24 hours from publish. Future-dated content beyond a 5-minute
  skew tolerance and implausibly long-lived statuses are rejected.
- Late joiners request statuses from online authors. An author answers only
  for its own unexpired status; offline authors cannot be queried.

**5.3 storage, cleanup and viewer**
- Status blobs live in a new IndexedDB `statuses` store (schema v4), keyed by
  author. They are excluded from JSON export and from chat clear operations.
- Expiry is enforced on receive, list/view, a 30-second cleanup timer, and
  app resume (`visibilitychange`). Expired blobs are deleted then, not only
  by a running timer.
- Status strip, composer and full-screen viewer: keyboard arrows, Space
  pause, Escape close, touch edge navigation, loading/empty/error states,
  separate playback progress and remaining-expiry labels.
- Reduced-motion CSS, focus trap and focus return are applied to the viewer
  and composer.

## 2. Verification

- `pnpm test`: **114/114** across 13 files. Status coverage includes caption
  bounds, replacement, fake-clock expiry at the 24-hour boundary, future and
  over-long timestamps, late-join request, room isolation, tampered media,
  quota failure and export exclusion.
- `pnpm typecheck` clean; `svelte-check` 0/0; `vite build` succeeds.
- Headless UI smoke: composer accepted a real JPEG, compressed it to
  141,543 bytes, published it, and the peer received caption/dimensions.
- Real devices (room `STAT23`):
  - Mac published 6,956-byte status; Pixel received it;
  - Pixel published 7,669-byte status; Mac received it;
  - replacement left exactly one status for the author;
  - a late joiner received both authors' statuses;
  - forced expiry removed the record and blob from the list;
  - status strip and viewer opened on the Pixel.

## 3. Not run / pending

- Real 24-hour wall-clock expiry was not awaited; the boundary is covered by
  fake-clock tests and the forced-expiry device check.
- Touch gestures beyond edge navigation, screen-reader narration and a full
  mobile visual matrix remain Phase 6 work.
- No replies, view receipts, text-only stories, verified badges, camera
  capture or multi-item stories were added.