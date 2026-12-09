# LAN Chat 0.6 — nearby rooms and join requests

Agreed scope for the release after 0.5.x. Written from the requirement
"when someone first lands on the app they can see the rooms on the local
network and ask to join one". Each phase lands as its own commit, with tests,
typecheck, svelte-check, docs and a browser check, as in 0.5. Signaling never
carries chat payloads. App and server ship as one bundle.

## 1. Requirement, as understood

1. The landing screen shows a live list of **nearby rooms**: rooms on the LAN
   Chat server the person opened the app from.
2. A person who is not in a room can **ask to join** it from that list,
   without knowing the room code.
3. People already in the room see the request and **approve or deny** it.
4. On approval the requester is admitted and the chat opens.

"Scan" means ask the server. A web page cannot scan a network or use mDNS, and
every device on the LAN reaches the same server, so the server is the only
place that knows which rooms exist. Other LAN Chat servers on the same network
are out of scope.

## 2. Decisions (agreed)

| Topic | Decision |
|---|---|
| Which rooms are listed | **Opt-in per room.** The owner turns on "Visible on this network" (off by default). All existing rooms, and invite-only use, stay private. |
| Who approves | **Any current member.** The first decision wins. The owner can still remove anyone afterwards. |
| What the list shows | **Room name, member count, state** (open, full, closed). No member nicknames, and never the room code. |
| Locks | **Owner approval replaces the passcode.** A locked room is shown as "closed" and cannot be requested until the owner unlocks it. |
| Other requirements | Operator switch to turn discovery off, like `LINK_PREVIEWS`. In-memory only, like rooms today. |

Risk accepted with "any member": one member can let someone in without the
others agreeing. Mitigations built in: every member sees who decided and when,
the owner can remove the admitted person (removal is permanent while the room
exists), and requests are limited so a stranger cannot flood a room.

## 3. Design

### 3.1 Room name and visibility

- A room gains an optional **name** (1 to 40 characters, no control characters)
  and a **visible** flag, both set by the owner, both in memory.
- A room can be visible only if it has a name; turning visibility on with no
  name uses "<owner nick>'s room".
- Ownership hand-over (existing rule) carries the name and flag with the room.
- A room with no live members disappears from the list, because the room
  itself is gone.

### 3.2 Discovery socket

- A client that has not joined sends `discover`. The server replies with the
  current list and then pushes updates until the socket closes or the client
  joins.
- Each entry: an opaque **listing id** (random, unrelated to the room code),
  name, member count, capacity (5), and state `open` / `full` / `closed`.
- The list is capped (50 entries) and sorted by name. Updates are batched so a
  busy room does not spam subscribers.
- The existing per-address socket cap and frame throttle apply.

### 3.3 Join requests

1. Requester sends `request-join { listing, nick, pid }`. One pending request
   per identity and room; a removed profile is refused.
2. The server sends `join-request { id, nick }` to every member of the room.
3. A member answers `request-decide { id, approve }`. The first answer wins;
   the server tells every member `join-request-decided { id, by, approve }` so
   other open prompts close and the decision is visible.
4. On approval the server marks the requester's identity as admitted and sends
   them `request-approved { room, token }`. The client then joins normally with
   the room code and token. The token is single use, bound to that identity,
   and expires after 60 seconds. It replaces the passcode check only; the
   room-full limit and the removed list still apply.
5. On denial the requester gets `request-denied`.

Limits (all constants in `protocol.ts`, all tested): a request expires after
2 minutes; at most 5 pending per room; at most 3 requests per address per
minute; after a denial the same identity cannot ask the same room again for
5 minutes; a requester who closes the socket cancels the request.

### 3.4 Operator switch

`ROOM_DISCOVERY=off` (default `on`): `discover` returns "not available", the
owner toggle is hidden, and `/health` reports the state. Same pattern as
`LINK_PREVIEWS`; documented in `OPERATOR_RUNBOOK.md`.

### 3.5 Protocol compatibility

All messages are additions. `PROTOCOL_VERSION` stays 1 unless Phase A shows
that an older client breaks on an unknown server message. New client against an
older server: `discover` is refused, and the client hides the nearby-rooms
panel instead of showing an error.

### 3.6 Interface

- **Landing:** a "Nearby rooms" section above the code field. Live list; empty
  state "No rooms are visible right now"; a full or closed room is shown but
  its button is disabled with the reason. "Ask to join" turns into
  "Waiting for approval… Cancel". Approved opens the chat. Denied, expired and
  full show a plain message.
- **Inside a room:** a request banner for every member with Approve and Deny.
  It closes by itself when someone else decides. People panel shows pending
  requests.
- **Room controls (owner):** a name field and a "Visible on this network"
  switch next to lock and passcode, with a line saying what becomes visible.

## 4. What is not in scope

- Rooms on other servers, other subnets, or found with mDNS.
- Member nicknames, avatars or a message with the request.
- Notifications when the app is closed.
- Persisting room names or requests across a server restart.
- Any change to DataChannel payloads, storage or the history export.

## 5. Phases

| # | Phase | Scope |
|---|---|---|
| A | Server: names, visibility, discovery | `room-name` and `room-visible` owner messages; room state carries both; `discover` subscription with listing ids, caps and batching; `ROOM_DISCOVERY` switch and `/health`; check what an older client does with unknown server messages. Server tests. |
| B | Server: join requests | `request-join`, `join-request`, `request-decide`, admission token, expiry, per-room and per-address limits, denial cooldown, cancel on disconnect, interaction with lock, passcode, removed and full. Server tests. |
| C | Client: room controls | Name field and visibility switch in the owner's room controls; signaling methods and wire validation for the new messages. |
| D | Client: landing and approvals | Nearby-rooms list, request flow and states on the landing screen; approval banner and People-panel entries for members. |
| E | Verification and docs | Multi-profile browser run of the whole flow (request, approve, deny, expire, cancel, full, closed, removed, owner hand-over, discovery off); throttle and limit checks; `protocol-events.md`, `OPERATOR_RUNBOOK.md`, README, release notes, plan status. |

Release is a separate step, after the phases pass.

## 6. Acceptance

- A device with no room code sees a listed room within 2 seconds and joins it
  after a member approves.
- A room that is not visible never appears, and no list entry contains a room
  code or a member nickname.
- Two members deciding at once produce one decision and consistent prompts.
- A denied person cannot flood: the limits above hold under test.
- Locked rooms take no requests; passcode rooms admit on approval without the
  passcode; removed profiles stay out.
- `ROOM_DISCOVERY=off` hides the panel and the toggle, and the server refuses
  `discover`.
- 5-peer capacity and the existing room controls behave as before.
- `network-audit` stays PASS and all existing browser checks still pass.

## 7. Not verified yet

- Behaviour of an older client when the server sends a message it does not
  know (checked in Phase A).
- Discovery on the Pixel and on Safari/Firefox (the supported baseline is
  Chrome on the Mac and Chromium 140 on the Pixel).
- Whether 5 minutes and 2 minutes are the right cooldown and expiry for real
  use; they are constants so they can be tuned after the pilot.
