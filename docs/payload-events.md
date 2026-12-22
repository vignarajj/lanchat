# Payload protocol v1 — DataChannel event inventory

Source of truth: `app/src/lib/wire.ts` (envelopes + validation) and
`app/src/lib/files.ts` (binary chunk framing). These frames travel only over
WebRTC DataChannels. The signaling server never sees them.

Every envelope is versioned (`v: 1`) and binds `room`, `sender` (persistent
profile id), `conversationId`, `id` (message or transfer id) and `ts`.
Receivers reject malformed frames, wrong-room frames, spoofed senders and
frames for a different conversation.

## Identity handshake

| Frame | Shape | Notes |
|---|---|---|
| hello | `{v,kind:'hello',room,sender,id,ts,conversationId:'',nick,avatar}` | Sent when the DataChannel opens. Binds the server peer connection to a persistent profile id. A hello claiming the local profile id is rejected. |

## Direct messages

| Frame | Shape | Notes |
|---|---|---|
| msg | `{v,kind:'msg',room,conversationId,sender,id,ts,seq,text,rich?,sticker?,link?,ttl?,timer?,timerVersion?}` | `text` is plain text. A frame holds ≤32 KiB; a longer message (up to 1 MiB, refused quietly beyond) is sent as pieces, `part: {i, n}` on each (first piece carries `rich`, `link` and `ttl`), and put back together before it is stored or shown. `seq` is the sender's per-conversation sequence. A sticker message has empty `text` and a `sticker` (see Stickers). `link` is a link preview card (see Link cards). `rich` is the formatted form of `text` (see Formatted messages). `ttl`, `timer` and `timerVersion` are for disappearing messages (see Disappearing messages). |
| ack | `{v,kind:'ack',room,conversationId,sender,id,ts,ackId}` | Sent only after the receiver's durable write. `ackId` is the message id. Duplicate messages are re-acked. |
| typing | `{v,kind:'typing',room,conversationId,sender,id,ts,typing}` | Ephemeral; throttled to one frame per 1.5 s and expires after ~4 s. Never persisted. |

Delivery states are `queued → pending → sent → delivered`, or `failed`.
`delivered` requires the receiver ack. Ack timeout is 10 s; manual retry
reuses the message id and sequence. There are no read receipts.

Offline delivery (0.5, direct chats only): a message written while the other
person is offline is stored as `queued` on the sender's device. When that
person's `hello` arrives, in any room, the sender sends everything queued
for them, oldest first, with the original ids, stamped with the current
room. A connection lost before the ack, or a reload, returns unacknowledged
messages to `queued`; receivers dedupe by id and re-ack, so the resend is
safe. At most 100 messages wait per person, and the sender can cancel a
queued message. Nothing is stored on the server or on other peers. Group
messages and files are not queued.

## Files

| Frame | Shape | Notes |
|---|---|---|
| file-offer | `{…,id:transferId,name,size,fileType,chunkSize,totalChunks,ttl?}` | The receiver sets the size limit (phones 100 MiB, computers none; without disk storage 100 MiB) and declines with the reason; files over 25 MiB are written to private disk storage. Chunk ≤16 KiB, totalChunks must match size/chunkSize. Offer expires after 5 min. No bytes before accept. `ttl` marks a disappearing file. |
| file-batch | `{…,id:batchId,files:[{id,name,size,fileType}]}` | One question for up to 100 files. Each file's own `file-offer` follows later under the same `id`, and is taken without asking only if name, size and type match, once. |
| file-batch-reply | `{…,id:batchId,accepted:[id],refused:[{id,reason}]}` | Answer to a batch. The sender offers the accepted files one at a time; `file-cancel` with the batch or a file id withdraws it. |
| file-accept | `{…,id:transferId}` | Receiver consent. |
| file-decline | `{…,id:transferId,reason}` | Receiver declines, is busy, or cannot store. |
| file-cancel | `{…,id:transferId,reason}` | Either side cancels; partial data is dropped. |
| file-end | `{…,id:transferId,totalBytes,totalChunks,sha256}` | Sender finished all chunks. `sha256` is the SHA-256 of the SHA-256 digests of each 4 MiB segment of the file, in order. |
| file-progress | `{…,id:transferId,received}` | Receiver → sender, about every 4 MiB taken. The sender stays at most 16 MiB ahead, and gives up if no report arrives within the stall window. |
| file-complete | `{…,id:transferId,ok,error}` | Receiver persisted the validated blob, or failed (storage/integrity/incomplete). Sender shows delivered only on `ok:true`. |

Binary chunk frame (ArrayBuffer):

```
[magic "LC1"][type=1][uint32 BE header length][JSON header][payload]
header = { transferId, conversationId, index }
```

Chunks are strict-order, at most 16 KiB, and validated against the expected
length (the final chunk may be shorter). The receiver checks chunk
order/count/total length and the whole-file SHA-256 before persisting. One
outgoing and one incoming transfer run at a time. Sender/relay queues are
bounded by a 1 MiB high-water mark and one-chunk-at-a-time reads; text and ack
frames interleave with the transfer.

## Groups (every member to every member)

Since 0.10 a group has no host. Group frames carry `conversationId = grp:<uuid>`,
`sender` (the author) and `via` (the peer that put the frame on this channel; it
must be the peer's own profile). A member sends to every other member over the
direct channel; nobody relays. A member is listened to only if they are in the
group, and a member speaks only for themselves, except that a member who holds a
message may send it on to someone who missed it (`group-msg` with the original
author in `sender`). Outsiders and forged membership are dropped.

| Frame | Purpose |
|---|---|
| group-invite | Sender → member: membership (2 to 100, avatars left out above 8), name, `hostId` (who made it; only a label), created time, and the current `photo`, `about`, `infoAt`, `infoBy`. Sent when the group is made and again whenever two members connect; a member who never had the group takes it, one who has it takes a later name, picture or description from it. |
| group-msg | Author → every member: text (or `sticker`), optional `rich` and `link`, author `seq`, a Lamport-style `relaySeq`, the author's `ts` (a time far from the receiver's clock is clamped). A long text is split: `part {i, n}` marks piece `i` of `n`; the first carries the extras, the receiver joins the pieces before using the message. |
| group-ack | Recipient → author: `ackId`, `recipientId`. Delivery is tracked per member; a message is *delivered* when every member still in the group has it. |
| group-typing | Ephemeral, to every member, never persisted. |
| group-system | `member-left`: a member says that they left. Only a member can say it, about themselves. |
| group-have | Sent when two members connect: the ids of the latest 500 messages held and who is known to have left. The other sends what is missing and notes who left. |
| group-info | A member changed the name, picture (`photo`, an image data URL or an emoji) or description (`about`, ≤500 characters). The later `infoAt` wins, ties by `infoBy`. Sent by the one who changed it. |
| group-file-offer | Author → every connected member: file metadata; each member consents. |
| group-file-accept / decline | Member → author about themselves. |
| group-file-cancel | Author → member (stop, offer expired, slow recipient), or member → author about themselves. |
| group-file-end | Author → each accepting member: totals + SHA-256. |
| group-file-complete | Member → author: `ok` / error for that member. |

A message for a member who is away waits on the author's device and goes out when
their link opens. The author sends file bytes to accepting members three at a
time; a member waiting for a turn is not timed out. A member whose link stays
full for 10 s is failed alone as "slow recipient", and members who never answer
within the 60 s offer window are let go. Group file chunks reuse the binary
chunk frame. (`group-file-flow` and the relay it served were removed in 0.10.)

A group message is not kept for people who left; nothing for a member who
removed the chat is sent again (a hidden `left` record stops the group coming
back).

## Statuses (room-scoped photo)

Status frames are direct author → connected room peer; they are never
relayed by the server or gossiped by other peers. `joined.serverTime` gives
a shared clock reference; publish/expiry times are server-relative.

| Frame | Purpose |
|---|---|
| status-offer | Author metadata: caption, JPEG/PNG mime, dimensions, size, chunk size/count, SHA-256, publish/expiry. |
| status-end | Author finished all chunks; totals + SHA-256. |
| status-request | Late joiner asks a specific online author for its current status. |

Chunks reuse the binary chunk frame with `conversationId: "status"`. One
status per author is stored; a newer post replaces the old one. Expiry is
24 h from publish, with a 5-minute clock-skew tolerance and a 1 MiB
compressed-size cap.

## Room announcement

| Frame | Shape | Notes |
|---|---|---|
| room-announce | `{v,kind:'room-announce',room,sender,id,ts,conversationId:'',text,postedAt}` | The room owner's pinned notice, at most 500 characters; an empty `text` clears it. |

The owner sends it to every connected peer and again to each peer whose
channel opens later. A receiver keeps it only when the frame arrives on the
owner's own channel and `sender` is the current owner's profile id (from the
signaling `room` frame). It is dropped when ownership passes to someone else.
Nothing is stored.

## Stickers

`sticker` is optional on `msg` and `group-msg` and is validated on receipt;
a frame with an invalid sticker is dropped.

- Built-in: `{pack, id}`. `pack` is 1–32 chars `[a-z0-9-]`, `id` 1–64 chars
  `[A-Za-z0-9_-]`, and there is no image data. The artwork ships in the app
  (`faces`, `notes`); an unknown pack or id shows a plain "Sticker" tile.
- Custom: `{pack:'custom', id, data}`. `data` is a base64 PNG, JPEG or WebP
  data URL of at most 48,000 characters (SVG is refused). It is shown
  through `<img>`, which the CSP already allows for `data:` images.

Custom stickers are made on the sender's device (centre square, at most
256 px) and kept in the IndexedDB `stickers` store (schema v5), at most 60
per browser. Clearing chat history keeps this library. The all-chats export
and a history move carry it; a single-chat export does not (exported messages
keep their own sticker).

## Disappearing messages

Direct chats only; group frames never carry these fields. Timers are in
milliseconds: 300000 (5 minutes), 3600000 (1 hour), 86400000 (24 hours) or
604800000 (7 days). Any other value drops the frame.

- **Timer notice**: a `msg` with `timer` (one of the values above, or 0 for
  off), `timerVersion` (integer ≥1), empty `text` and no `sticker`, `link` or
  `ttl`. It is stored, queued while the other person is offline, retried
  and acknowledged like any message. A device applies it only if its
  `timerVersion` is higher than the chat's current one, or equal with a
  larger sender profile id. A notice that loses is acknowledged but not
  shown, so both devices settle on the same setting and show the same last
  notice. Notices do not count as unread and are kept in exports.
- **`ttl` on `msg`**: the timer in force when the message was written. The
  receiver honours it whatever its own setting. The countdown starts at
  delivery: on receipt for the receiver, when the ack arrives for the
  sender. A message still waiting (queued) does not count down.
- **`ttl` on `file-offer`**: both copies count down from when the transfer
  ends; an offer that never completes counts down from the offer.

Each device stores the deadline as `expiresAt` (IndexedDB schema v6 indexes
it on messages and files) and removes due records at start-up and when the
next deadline passes, using its own clock. A removed message leaves a
tombstone (id, order, state only), so a late resend of the same id is
acknowledged but not shown again. Files are deleted outright; one still
being transferred is checked again a minute later. Export leaves out
disappearing messages, their tombstones and disappearing files.

## Formatted messages

`rich` is optional on `msg` and `group-msg`: a small subset of HTML, at most
16 KiB UTF-8, sent alongside `text`, which always carries the same words
plain. Apps that do not know `rich` show `text`. A `rich` that is too large or
not a string is dropped and the message is kept.

Nothing in `rich` is trusted. Every receiver cleans it before showing it
(`app/src/lib/rich.ts`): only bold, italic, underline, strikethrough, line and
paragraph breaks, lists, quotes, code, one heading size and links survive; the
only attributes are `href` (`http`, `https` or `mailto`) and `data-align`
(`center` or `right`). No images, styles, classes or scripts.

## Games and polls (`app`)

`app` is optional on `msg` and `group-msg` (0.12): a game invite, reply, move or
end, a poll, vote or poll close, or (0.13) a reaction `{t:"react", m, e}` (shapes in `app/src/lib/app-message.ts`), at
most 4 KiB. It is queued, acknowledged and caught up like any message; apps that
do not know it show `text`. A bad `app` is dropped and the message kept. It never
travels on a sticker, a timer notice or a long message in pieces, and carries no
`ttl`: games and polls are not offered where a disappearing timer is on. Invites
and polls show in the chat; every other step is silent (no line, preview, unread,
sound or search result).

## Link cards

`link` is optional on `msg` and `group-msg` and is validated on receipt; a
frame with an invalid card is dropped.

`{url, title?, description?, site?, image?}`:

- `url`: an `http:` or `https:` URL of at most 2,048 characters, normalised.
- `title` (≤200 characters), `description` (≤300) and `site` (≤80): trimmed
  plain text with no control characters. They are shown as text, never as
  HTML.
- `image`: a base64 PNG, JPEG or WebP data URL of at most 48,000 characters,
  the same rule as custom stickers.

The sender builds the card before sending. Its browser asks this server
(`POST /link-preview`, below) for the page's title, description, site name
and picture, then re-encodes the picture to at most 400 px as WebP (JPEG if
WebP is not available). If the server has previews switched off, refuses the
link or cannot reach it, or the person sends before the preview arrives, the
card holds only `url` and `site`: a plain card. The person can remove the
card before sending. Receivers never fetch anything: the card is drawn from
the frame alone, and opening the link is the person's own click (new tab, no
referrer). A sticker message carries no card. Cards are stored with the
message and survive offline queueing and reload.

### `POST /link-preview` (HTTP, same origin)

Body `{"url": "…"}` as `application/json` (≤4 KiB). The answer is always JSON:

| Status | Body | When |
|---|---|---|
| 200 | `{ok:true, card}` | Preview built |
| 200 | `{ok:false, reason}` | No preview, for example `off`, `bad-url`, `port`, `blocked`, `rate`, `busy`, `timeout`, `redirects`, `status-NNN`, `content-type`, `too-large`. The app shows the plain card. |
| 400 / 403 / 405 / 413 / 415 | `{ok:false, reason}` | Malformed request: no URL string, another origin, not POST, body too large, not JSON |

## History move

Moves a browser's history to another device over the room's DataChannels.
The server only sees an ordinary join.

The old device shows a QR code for `/?room=CODE#move=SECRET`. `SECRET` is 32
random hex characters. It sits in the URL fragment, which browsers never send
to the server, and the new device removes it from the address bar on load.
After the new device joins the room, it sends a request to each peer as that
peer's channel opens (once per peer):

| Frame | Fields | Rule |
|---|---|---|
| `move-request` | `secret` | New → every peer. Only the device that made the code answers, once, within 10 minutes. A wrong secret is ignored. |
| `move-start` | `id`, `chars`, `chunks`, `sha256` | Old → new. The history is one JSON text of at most 64 MiB, split into `chunks` = ⌈`chars` / 16,000⌉ parts. |
| `move-chunk` | `id`, `index`, `data` (1–16,000 chars) | Old → new, in order. Out-of-order or oversized parts fail the move. |
| `move-done` | `id`, `ok`, `error` | New → old, once the text matches `sha256` and is saved, or with the reason it was not. |

The history text has the same format as the all-chats export file. Move
frames are handled before any other manager sees them, and they are never
stored. If either side leaves or closes the dialog, the move fails, and the
code cannot be used again. Starting over makes a new code.

### History file format (export, import and move)

An export is `{app:"lanchat", version:1, exportedAt, scope, conversations,
groups, messages, files}`. It also has `profile` (`{id, nick, avatar}`).
The all-chats export adds `stickers` (custom stickers). A 0.4.0 export has
no `profile`; on import, the owner is worked out from its chats. Import and move read this format, and
rebuild every record field by field, dropping anything malformed. They skip:

- disappearing messages and files;
- messages and files for chats that are not in the file;
- records whose id this browser already has.

Transfers that were still running are marked interrupted. File bytes are
never included.

A browser with no chats of its own takes over the history's profile: its
id, nickname and avatar. A browser with chats of its own accepts only its
own profile's history; anything else is refused with a message. The page
reloads after an import so every chat starts from the merged history.

## Signaling addition (optional)

`join` may include `pid`, the persistent browser-profile id (1–64 chars).
When present, a second tab with the same `pid` takes over the older session
even if the nickname changed. Older clients omit it and keep nick-based
takeover. The field is additive; the wire protocol remains v1.
