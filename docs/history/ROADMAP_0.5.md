# LAN Chat 0.5 — feature plan

Agreed scope for the release after 0.4.0. Each phase lands as its own commit on
`feature/0.5`, with tests, typecheck, svelte-check, docs and a browser check.
The rules carried over from the MVP plan still apply. Signaling never carries
chat payloads. Storage changes are additive IndexedDB upgrades. App and server
ship as one bundle.

| # | Phase | Scope |
|---|---|---|
| 1 | QR join | Invite dialog with a QR code for `<origin>/?room=CODE`, which opens the app with the code filled in. A second QR code downloads the server certificate (`/lanchat.crt`), with device setup steps. |
| 2 | Room controls | The room creator is the owner. Ownership passes to the longest-present member when the owner leaves. The owner can lock the room (existing members can still reconnect), set a passcode, remove a member (they cannot rejoin while the room exists) and post a pinned announcement. Room state is in memory only. |
| 3 | Offline delivery | Direct messages to an offline person wait on the sender's device ("Waiting for …"). They are sent automatically when both are online in the same room again, and the queue survives reload. Groups are excluded. |
| 4 | Emojis and stickers | A built-in emoji picker and built-in sticker packs, plus custom stickers made from a photo. Works in direct and group chats. |
| 5 | Previews | Inline image preview and video player, a PDF viewer (bundled pdf.js) and sanitized Markdown rendering. All include download. The 25 MiB file cap is unchanged. |
| 6 | Link preview cards | When the server has internet, it fetches the title, description and image of a link. The sender attaches the card, so receivers never contact the site. Without internet, a plain card shows the site and URL. The fetcher refuses private addresses, and the operator can switch it off. |
| 7 | Disappearing messages | Direct chats only. Timers are off, 5 min, 1 h, 24 h or 7 days, set per chat. Both sides see a notice when the timer changes. The timer starts at delivery, and attached files are deleted too. These messages are excluded from export and history move. |
| 8 | History move | Import an export file (merged, duplicates skipped), or send history device to device over the LAN after scanning a pairing QR code. The new device takes over the profile identity. |
| 9 | 0.5.0 release | Version bump, release docs, audits and full verification. |

Status is tracked in `docs/history/PLAN_STATUS.md`.
