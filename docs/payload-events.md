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
| msg | `{v,kind:'msg',room,conversationId,sender,id,ts,seq,text}` | `text` is plain text, ≤8 KiB UTF-8. `seq` is the sender's per-conversation sequence. |
| ack | `{v,kind:'ack',room,conversationId,sender,id,ts,ackId}` | Sent only after the receiver's durable write. `ackId` is the message id. Duplicate messages are re-acked. |
| typing | `{v,kind:'typing',room,conversationId,sender,id,ts,typing}` | Ephemeral; throttled to one frame per 1.5 s and expires after ~4 s. Never persisted. |

Delivery states are `pending → sent → delivered`, or `failed`. `delivered`
requires the receiver ack. Ack timeout is 10 s; manual retry reuses the
message id and sequence. There are no read receipts and no offline outbox.

## Files

| Frame | Shape | Notes |
|---|---|---|
| file-offer | `{…,id:transferId,name,size,fileType,sha256,chunkSize,totalChunks}` | ≤25 MiB, chunk ≤16 KiB, totalChunks must match size/chunkSize. Offer expires after 60 s. No bytes before accept. |
| file-accept | `{…,id:transferId}` | Receiver consent. |
| file-decline | `{…,id:transferId,reason}` | Receiver declines, is busy, or cannot store. |
| file-cancel | `{…,id:transferId,reason}` | Either side cancels; partial data is dropped. |
| file-end | `{…,id:transferId,totalBytes,totalChunks,sha256}` | Sender finished all chunks. |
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

## Groups (creator-hosted relay)

Group frames carry `conversationId = grp:<uuid>`, `sender` (the original
author), `via` (the peer that put the frame on this channel) and the normal
room/version/id/timestamp fields. The host validates membership on every
frame; members accept relayed frames only from the group host. Outsiders and
forged membership are dropped.

| Frame | Purpose |
|---|---|
| group-invite | Host → member: immutable membership snapshot (3–5), name, host id, created time. |
| group-msg | Author → host → members: text, author `seq`, host `relaySeq`. Retries reuse both. |
| group-ack | Recipient → host → author: `ackId`, `recipientId`, `relaySeq`. Host receipt is not delivery to everyone. |
| group-typing | Ephemeral, host-relayed, never persisted. |
| group-system | Host-generated `created` / `member-left` / `group-ended`, host `relaySeq`. |
| group-file-offer | Author → host → members: file metadata + per-recipient consent. |
| group-file-accept / decline / cancel | Recipient consent/cancellation via the host. |
| group-file-end | Author → host → accepting recipients: totals + SHA-256. |
| group-file-complete | Recipient → host → author: `ok` / error for that recipient. |

Group file chunks reuse the binary chunk frame. The host forwards bytes only
to accepting recipients and keeps a bounded 4 MiB queue per recipient; a
slow recipient is failed independently.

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

## Signaling addition (optional)

`join` may include `pid`, the persistent browser-profile id (1–64 chars).
When present, a second tab with the same `pid` takes over the older session
even if the nickname changed. Older clients omit it and keep nick-based
takeover. The field is additive; the wire protocol remains v1.