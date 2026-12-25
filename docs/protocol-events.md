# Signaling protocol v4 — event inventory

Single source of truth: `server/src/protocol.ts` (shared with the app through
the `@protocol` alias). Payloads (chat, files, statuses) never traverse the
signaling channel — it routes connection setup only.

## Handshake

A join frame carries `pv` (protocol version). `pv` missing or not an integer →
`bad-frame`. Integer `pv !== PROTOCOL_VERSION (4)` → `version-mismatch` error
and the server closes the socket with code 4009.

**Identity (v4).** The server sends `{type:'challenge', challenge}` as soon as a
connection opens (32 random bytes, base64url, new for every connection). `join`
and `request-join` must carry `pid` (persistent browser-profile id, 1–64 chars),
`key` (the profile's raw P-256 public key, base64) and `signature` (ECDSA
P-256 with SHA-256, IEEE P1363, base64). The signed text is the JSON array
`["lanchat.join.v1", challenge, room, pid]` for a join and
`["lanchat.ask.v1", challenge, listing, pid]` for a request. A missing or wrong
signature is `identity-invalid`. A client that gets no `challenge` within 5 s
(an older server) sends the join unproven, so it is refused by name.

**Who gets in.** The server keeps *people*: a name, a PIN hash and up to 10
browsers (`pid` + `key`), at most 2000 people, saved in `admin.json`.

| Browser | Name | Answer |
|---|---|---|
| known (`pid` and `key`) | free, or its own | admitted, no PIN |
| unknown, `pid` nobody's | nobody in the room holds it | `pin-setup` until the join carries `newPin`; the person is made only when the join succeeds |
| unknown | held in the room by someone | `pin-required` until it carries that person's `pin`; the browser is then added to them |
| unknown, `pid` is someone's | any | that person's `pin`, or `nick-taken` if someone else holds the name |

A name is held in a room while the room remembers a member of that name
(any case) who is a person. A room's rules (removed, lock, passcode,
one-per-address, name in use) apply after this, to the person: all their
browsers count as one, so a PIN admits them where they were a member, and a
removal keeps every browser of theirs out. Admitting them closes their own
other sessions in the room (`session-taken`); a refused join closes nothing.
Payload frames (chat/files) are documented separately in `payload-events.md`.

## Client → server

| Frame | Shape | Notes |
|---|---|---|
| join | `{type:'join', room, nick, pv, pid, key, signature, pin?, newPin?, passcode?, admit?, creator?}` | `room` exactly 6 chars `[A-Z0-9]`, `nick` 1–32 chars trimmed, `pid` 1–64 chars, `key` and `signature` at most 128 chars (see Handshake), `pin` and `newPin` exactly 6 digits, optional `passcode` (string, at most 128 chars), optional `admit` (0.6: the token from `request-approved`, 1–64 chars), optional `creator` (boolean: this browser made the room; ignored when the server has an admin), optional `admin` (v2: admin sign-in token, 1–128 chars) |
| leave | `{type:'leave'}` | drops the peer from its room |
| room-admin | `{type:'room-admin', admin}` | (v2) this connection, already in a room, has signed in as admin |
| room-lock | `{type:'room-lock', locked}` | owner only; `locked` is a boolean |
| room-passcode | `{type:'room-passcode', passcode}` | owner only; 4–32 chars after trimming, no control characters; `null` removes it |
| room-remove | `{type:'room-remove', peer}` | owner only; `peer` is a session id from the roster |
| room-delete | `{type:'room-delete'}` | owner only; ends the room for everyone (see Room controls) |
| room-name | `{type:'room-name', name}` | owner only (0.6); 1–40 characters after trimming, no control or direction-override characters; `null` goes back to the default name |
| room-visible | `{type:'room-visible', visible}` | owner only (0.6); lists or unlists the room in the nearby-rooms list |
| discover | `{type:'discover'}` | (0.6) from a socket that has not joined a room: asks for the nearby-rooms list |
| request-join | `{type:'request-join', listing, nick, pid, key, signature, pin?}` | (0.6) from a socket that has not joined: ask the members of a listed room to let this person in. `listing` is the id from the list, never a room code |
| request-cancel | `{type:'request-cancel'}` | (0.6) withdraw the open request. Closing the socket does the same |
| request-decide | `{type:'request-decide', id, approve}` | (0.6) any member of the room answers a request; the first answer wins |
| relay | `{type:'relay', to, kind:'sdp'\|'ice', payload}` | routed to `to` only if both peers share the room |
| pin-change | `{type:'pin-change', pin, newPin}` | (v4) from a connection in a room: change that person's PIN. Wrong tries count towards the same limits |

## Server → client

| Frame | Shape | Notes |
|---|---|---|
| challenge | `{type:'challenge', challenge}` | (v4) first frame on every connection; signed by `join` and `request-join` |
| pin-changed | `{type:'pin-changed', result}` | (v4) `ok`, `pin-wrong` or `pin-locked-out` |
| joined | `{type:'joined', id, nick, room, peers, serverTime?}` | full roster incl. self, each entry `{id, nick, pid?}` (v3: `pid`, the profile id, which stays the same when a connection is lost and made again, while `id` is new for every connection; the app files people by `pid` and uses `id` only to address `relay` frames); `serverTime` is the server wall clock for room-relative status expiry |
| peers | `{type:'peers', peers}` | roster delta broadcast on any membership change |
| relay | `{type:'relay', from:{id,nick}, kind, payload}` | setup traffic only |
| error | `{type:'error', code, message}` | see codes below |
| session-taken | `{type:'session-taken', message}` | this client was evicted: the same person joined from another tab or browser. It does not reconnect by itself |
| room | `{type:'room', owner, locked, passcode, name?, visible?, members?, removed?, maxFileBytes?}` | room controls state, sent to every peer after a join, leave, sweep or control change. `owner` is the owner's session id, or `null` while the owner is away; `passcode` only says whether one is set. Since 0.6 `name` (the owner's chosen name or `null`) and `visible` say how the room is listed, and `discovery` says whether the server offers the list at all (the operator's `ROOM_DISCOVERY`); the app shows the owner's listing controls only when it is `true`. `members` (`{pid, nick}`, up to 50) names everyone who has joined, connected or not, and `removed` lists the profile ids the owner removed; the app keeps what it learns so offline people stay listed. `maxFileBytes` (v2) is the admin's file size limit, absent for none; a change is sent to every room at once |
| rooms | `{type:'rooms', rooms:[{id,name,count,capacity,state}]}` | (0.6) the whole nearby-rooms list, sent to a `discover`-ing socket at once and again after every change |
| request-sent | `{type:'request-sent', id, ttlMs}` | (0.6) to the requester: the request reached the room's members and stays open `ttlMs` (2 minutes) |
| join-request | `{type:'join-request', id, nick}` | (0.6) to every member when someone asks to join; sent again to a member who joins while it is still open |
| join-request-resolved | `{type:'join-request-resolved', id, outcome, by?}` | (0.6) to every member when a request ends, so prompts close. `outcome` is `approved`, `denied`, `cancelled`, `expired` or `closed`; `by` is the nick of the member who answered |
| request-approved | `{type:'request-approved', id, room, token}` | (0.6) to the requester: join `room` on a new connection with `admit: token` within 60 s |
| request-denied | `{type:'request-denied', id, reason}` | (0.6) to the requester: `denied`, `expired` or `closed` (the room locked, filled or ended). A withdrawn request gets nothing |

## Error codes

| Code | Meaning | Connection effect |
|---|---|---|
| bad-frame | malformed JSON or unknown shape | error only; socket stays open |
| version-mismatch | join `pv` ≠ 4 | server closes socket (4009) |
| identity-invalid | (v4) no signature over this connection's challenge, or a wrong one | join or request refused |
| pin-setup | (v4) a new person: choose a PIN and send `newPin` | join rejected |
| pin-required | (v4) the name or profile id is someone's and this browser is unknown | join or request refused |
| pin-wrong | (v4) not that person's PIN | join or request refused; counts towards the limits |
| pin-locked-out | (v4) 5 wrong PINs for a person, or 20 from an address, within 15 minutes | refused for 15 minutes, even with the right PIN; known browsers are not affected |
| pin-reset | (v4) the admin reset this name | sent to sessions under it, whose sockets close (4003) |
| people-capacity | (v4) the server already holds 2000 people | a new name is refused |
| session-taken | the same person joined from another tab or browser | evicted client closed (4002) |
| room-full | the room is full | join rejected; client must stop and retry manually |
| room-capacity | server at MAX_ROOMS (200) limit | join rejected |
| bad-code | room code malformed | join rejected |
| unknown-peer | relay target not in the sender's room | error only |
| closed | sender is not in a room | error only |
| room-locked | the room is locked and this profile has never been in it | join rejected |
| nick-taken (join) | the name (any case) is used by someone live in the room, from another `pid` | join rejected; client must stop and retry manually. Also a `request-join` error, below. Added in 0.10.3 |
| address-in-use | Optional one-profile-per-IP limit reached. Takes precedence over a name collision. | Stop retrying and explain the server policy. |
| passcode-required | the room has a passcode and the join carried none | join rejected |
| passcode-wrong | the passcode does not match | join rejected; counts towards the limit |
| passcode-locked-out | 5 wrong passcodes from this address in 60 s | join rejected until the window passes |
| removed | the owner removed this profile from the room | sent to the removed peer, whose socket closes (4003); a later join is rejected |
| no-room | (v2) the server has an admin and there is no room with that code | join rejected |
| room-deleted | the owner deleted the room | sent to everyone in it, whose sockets close (4003); a later join with that code is rejected |
| not-owner | a control message from someone who is not the owner | error only |
| not-in-room | a control message from a socket that is not in a room | error only |
| bad-request | a control message with an invalid value | error only |
| discovery-off | `discover` or `room-visible: true` while the operator has `ROOM_DISCOVERY=off` | error only |
| in-room | `discover` or `request-join` from a socket that is already in a room | error only |
| request-unavailable | `request-join` for a listing that does not exist or is not listed (one answer for both, so ids cannot be probed) | error only |
| request-pending | this socket, or this profile for this room, already has a request open | error only |
| request-limit | the room already holds 5 open requests | error only |
| request-rate | 3 requests from this address in 60 s (refused ones count) | error only |
| request-cooldown | this profile was denied by this room in the last 5 minutes | error only |
| request-gone | `request-decide` for a request that was already answered, withdrawn or expired | error only |
| already-member | `request-join` from a profile that is already live in the room | error only |
| nick-taken | `request-join` under a name (any case) that someone live in the room already uses. A `join` under such a name is refused the same way from 0.10.3 (see above) | error only |
| throttled | per-socket frame limit exceeded (120 frames / 10s) | frame dropped; one error per 10 s violating window; the 5th window closes the socket (1008) |

## Connection policy

- **Origin check:** same-host origins always allowed; absent `Origin` (for
  non-browser clients) allowed; anything else must appear in the server's
  `allowedOrigins` list (e.g. the Vite dev origin `https://localhost:5174`).
  Violations are closed with 1008 before registration.
- **Heartbeats:** server pings every 15s; a socket missing both responses is
  terminated and swept.
- **Another tab or browser:** a join by a person who is already in the room, under
  any name, takes over their seat. The old socket gets `session-taken` and is
  closed; the new join proceeds as if the seat were free. Anyone else under a
  live member's nick is refused (`nick-taken`).
- **Restart:** with an admin, rooms are saved and come back; admin sign-ins do
  not. Without one (a server started without an admin store, as in tests),
  rooms are in memory and a restart loses them. Clients see a restart as a
  transport loss. Since 0.10 the client keeps retrying (backing off to one try
  every 15 s, and at once when the network returns or the tab is shown) and keeps
  every open DataChannel; it closes a link only when the channel itself closes, the
  server drops someone it had listed, or the owner removed them (`removed`).

## Admin (v2)

The packaged server and `pnpm dev` have an admin. Then:

- A join creates nothing: an unknown code is `no-room`.
- The owner of a room is a connected, signed-in admin; `owner` is `null` while
  none is there. Ownership never passes to a member, `creator` is ignored, an
  admin cannot be removed, and a valid `admin` token passes a lock, a passcode
  and an earlier removal.
- Rooms and their controls are saved and stay until deleted. A listed room
  shows in nearby rooms only while someone is in it.

Over HTTPS on the same port, JSON in and out, with `cache-control: no-store`.
Browser calls must come from an allowed origin. Signed-in calls carry
`Authorization: Bearer <token>`. Errors are `{error, message, retryAfterMs?}`.

| Request | Needs | Does |
|---|---|---|
| GET `/config` | nothing | `{admin, setUp, canSetUp, name?, logo?, maxFileBytes?}`; `{admin:false}` without an admin |
| POST `/admin/setup` `{passcode}` | the server computer, no passcode yet | sets it; returns `{token}` |
| POST `/admin/login` `{passcode}` | | returns `{token}`; wrong tries are limited |
| GET `/admin/session` | signed in | checks the token |
| POST `/admin/logout` | signed in | ends it |
| POST `/admin/passcode` `{current, next}` | signed in | changes it and ends other sign-ins |
| GET `/admin/rooms` | signed in | `{discovery, rooms:[{code,name,people,visible,locked,passcode}]}` |
| POST `/admin/rooms` `{name?, code?}` | signed in | makes a room; returns `{code}` |
| POST `/admin/room` `{code, name?, visible?, locked?, passcode?}` | signed in | changes it; `null` clears a name or passcode |
| POST `/admin/room/delete` `{code}` | signed in | deletes it; people in it get `room-deleted` |
| POST `/admin/branding` `{name?, logo?}` | signed in | name 1–30 characters; logo a PNG, JPEG or WebP data URL up to 48,000 characters; `null` restores the built-in one |
| POST `/admin/files` `{maxFileBytes}` | signed in | 10, 25, 100, 500 MiB or 2 GiB in bytes, or `null` |
| GET `/admin/people` | signed in | (v4) `{people:[{name,browsers,seen}]}`; never PINs or keys |
| POST `/admin/people/reset` `{name}` | signed in | (v4) forgets the PIN and browsers of that name (any case); sessions under it get `pin-reset`; `not-found` if nobody has it |

## Nearby rooms (0.6)

Additive to v1, so `PROTOCOL_VERSION` stays 1. An older client ignores the
`rooms` frame and the extra `room` fields (pinned by a test in
`app/src/lib/signaling.test.ts`); a newer client talking to an older server
gets `bad-frame` for `discover` and hides the panel.

- **Opt-in:** a room is listed only after its owner sends
  `room-visible: true`. The default is unlisted, so every existing way of
  joining is unchanged.
- **Name:** `room-name` sets the name shown; with none set the list shows
  "<owner nick>'s room" (cut to 40 characters). The name follows ownership
  when it passes to another member.
- **Entry:** `id` is a random opaque listing id, unrelated to the room code;
  `count` is the number of live members; `capacity` is 5; `state` is
  `closed` (locked), `full` (at capacity) or `open`, with closed winning.
  The list never contains the room code or any member's nick.
- **List:** visible rooms that still have a live member, sorted by name
  (case-insensitive, then id), at most 50.
- **Delivery:** the full list goes to a socket when it sends `discover`, then
  again after any change to a room's members, lock, name or visibility.
  Changes are coalesced for 250 ms, and nothing is sent when the list is the
  same as the last one sent. Joining a room stops the updates.
- **Operator switch:** `ROOM_DISCOVERY=off` refuses `discover` and listing.
  Naming a room and unlisting it still work.
- Joining a listed room still needs the room code, or a member's approval.

### Join requests

1. A socket that has not joined sends `request-join` with the listing id. The
   server answers `request-sent` and sends `join-request` to every member.
2. Any member sends `request-decide`. The first answer wins; a later one gets
   `request-gone`. Every member gets `join-request-resolved` with the outcome
   and who decided, so prompts close and the decision is visible.
3. On approval the requester gets `request-approved` with the room code and a
   token. They open a new connection and send `join` with `admit: token`. The
   token is 128 random bits, valid 60 s, bound to the profile that asked,
   single use, and stands in for the passcode only. A locked room, a full
   room and the removed list still apply.
4. On denial the requester gets `request-denied`, and that profile cannot ask
   the same room for 5 minutes.
- **Refused up front:** a room that is not listed, locked (`room-locked`),
  full (`room-full`), has removed this profile (`removed`), already has this
  profile in it (`already-member`), or already has someone using the same name
  (`nick-taken`).
- **Limits:** 1 open request per socket, 1 per profile and room, 5 per room,
  3 per address per minute, 2 minutes to answer. A request also ends when the
  requester disconnects or withdraws (`cancelled`) or the room goes away
  (`closed`). If the room locks or fills before an approval, the request ends
  `closed` and no token is issued.
- **Any member:** the room owner is not special here. The owner can still
  remove the person afterwards, and the removal lasts while the room exists.

## Room controls (0.5)

Additive to v1: older clients never send the control messages and ignore the
`room` frame.

- **Owner:** the profile that created the room (`pid`, or the nick for
  clients without one). If the owner's last connection goes, ownership waits
  30 s for them to come back, then passes to the longest-present live member.
  The creator takes it back whenever they rejoin. Their browser sends
  `creator: true`, so this also holds when the server restarted and someone
  else reconnected first; the first such claim on a room stands.
- **Members:** every profile that has joined. Members may always rejoin, so a
  reconnect never fails on a lock or passcode. Since v4 every browser of the
  same person counts as that member.
- **Lock:** newcomers get `room-locked`.
- **Passcode:** newcomers must send it in `join`. The server keeps only a
  SHA-256 hash, compares in constant time and never sends it back. Five wrong
  tries from one address within 60 s lock that address out for the rest of
  the window.
- **Remove:** the target gets `removed`, its socket closes with 4003, and its
  profile, and since v4 every browser of that person, cannot rejoin while the
  room exists. The owner cannot remove themselves. Someone who clears their
  browser data and picks another name is a new person, so removal is a social
  control on a trusted LAN, not a security boundary; the lock is the stronger
  control.
- **Delete:** everyone in the room, the owner included, gets `room-deleted` and
  their socket closes with 4003. Open requests to join end `closed`. The server
  remembers the last 1000 deleted codes, so a tab or an offline member cannot
  bring the room back; a restart forgets that list with everything else. Apps
  drop the room from their recent list. Chats and files on devices are not
  touched.
- **Lifetime:** controls live in memory with the room. When the last peer
  leaves, the room and its controls are gone; the next joiner starts afresh.
- **Announcement:** the owner's pinned notice is a DataChannel payload
  (`room-announce`, see `payload-events.md`), not a signaling message.
