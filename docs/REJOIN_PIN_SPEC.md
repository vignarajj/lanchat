# Rejoin PIN: design

Status: approved on 25 December 2026. Built; see section 15 for what differs.

## 1. Problem

- With "one session per IP" on, a person whose own other browser holds the seat cannot get in. The only way
  is to find that browser and close the tab.
- The server accepts whatever profile ID a browser sends (`join.pid`, `server/src/protocol.ts`) and uses it
  as the person's identity (`identityKey`, `server/src/rooms.ts`). The room list and room state send those
  IDs to members.

The second point follows from reading the code. It has not been tried against a running server. It means a
member who knows another member's ID could send it as their own and:

- push that person out of the room ("newer tab wins"), and
- pass a lock or passcode as an existing member, including after being removed by the admin.

It does not give owner controls on the shipped server: those need the admin sign-in. It does not forge
messages: members check each other's device keys separately.

## 2. Goal

- A person can get in from another of their browsers with their name and a 6-digit PIN, without finding and
  closing the old one.
- A browser the server already knows gets in with no PIN.
- Knowing someone's profile ID or name is no longer enough to act as them.

## 3. Non-goals

- **Moving chats to the other browser.** History stays where it is. "Move to another device" already does that.
- **Sharing one identity between browsers.** Each browser keeps its own profile ID and device key.
- **Changing member-to-member verification.** The device proof between members stays as it is.
- **Internet-facing accounts.** No email, recovery codes or passwords. The network remains the boundary.

## 4. Terms

- **Device:** one browser profile: its profile ID and its device public key (the signing key the app
  already creates).
- **Person:** a name, one PIN and one or more devices. Stored on the server.

## 5. Requirements

### Joining

1. The server sends a random challenge on each connection. Join and ask-to-join carry the profile ID, the
   public key and a signature over the challenge, room code and profile ID. A bad signature is refused.
2. **Known device** (ID and key both match): admitted as that person. No PIN.
3. **Unknown device, free name:** the app asks the person to choose a PIN, typed twice. A person record is
   made only when the join succeeds.
4. **Unknown device, reserved name:** the app asks for that person's PIN. If right, this device is added to
   the person.
5. A name is reserved in a room while the room remembers a member of that name who has a PIN. Compared
   without regard to case. It stays reserved while that person is offline.
6. Admitting a person first closes their own other sessions in that room, and only theirs. The one-per-IP
   and name checks run after that. A closed session does not reconnect by itself.
7. A wrong or missing PIN closes nothing.
8. A removed person stays removed on every one of their devices.
9. A person admitted on a new device counts as the member they already were for rooms they have joined
   (no passcode again, and a lock does not stop them).

### PIN

10. Six digits. Sent only over the existing encrypted connection. Never stored in the browser or logged.
11. Stored as a salted scrypt hash, as the admin passcode already is.
12. Five wrong tries for a person, or twenty from one address, within 15 minutes: refused for 15 minutes.
    Known devices are not affected, so nobody can lock a person out of their usual browser.
13. The admin can reset a name from the admin page. This removes the PIN and device list; the next device
    to use the name sets a new PIN.
14. A signed-in person can change their PIN from a known device by giving the old one.

### Limits and storage

15. People are saved in `admin.json` beside rooms and survive restarts. At most 10 devices each (the oldest
    unused is dropped) and a server-wide cap, so joining cannot grow the file without bound.
16. `admin reset` erases them with everything else.

## 6. Today and after

| Situation | Today | After |
|---|---|---|
| Same browser reloads | Admitted | Admitted, no prompt |
| Your other browser holds the seat | Refused until you close it | PIN once for a new browser; none after that. The old session is closed |
| Someone else shares your IP | Refused | Refused, as now |
| Someone takes your name while you are offline | Allowed | Asked for your PIN |
| Someone sends your profile ID | Admitted as you | Refused without your key or PIN |
| Site data cleared | New person, same name | Same name asks for the PIN |

Migration: yes. The first join after upgrading asks existing members to choose a PIN.

## 7. Interfaces

- **Protocol:** version 3 to 4. New server message `challenge`. `join` and `request-join` gain `key`,
  `signature`, optional `pin` and optional `newPin`.
- **New errors:** `pin-setup` (choose a PIN), `pin-required`, `pin-wrong`, `pin-locked-out`,
  `identity-invalid` (bad signature).
- **Compatibility:** protocol 3 clients are refused with the existing version message. The server serves the
  app, so a reload updates it.
- **Storage:** `admin.json` gains an optional `people` list. An older server ignores it and drops it at its
  next save, so rolling back loses all PINs.

## 8. Edge cases

- **Two existing browsers with the same name** (likely for anyone who has used two): the first to join after
  upgrading sets the PIN; the other enters it.
- **Two different people who used the same name:** the first after upgrade keeps it. The other picks a new
  name, or the admin resets it.
- **First use after upgrade is a trust step:** whoever claims a name first owns it. The admin reset is the
  remedy.
- **History move or restored backup:** the new browser takes the old profile ID with a new key, so it needs
  the PIN. Members are asked to verify the device again, as now.
- **Forgotten app lock passphrase** (keys erased, same ID): needs the PIN.
- **Renaming:** allowed to a free name. A name reserved by someone else is refused.
- **Two devices entering the PIN at once:** the later one stays; the earlier is closed.
- **Wrong PIN while the seat is held:** says the PIN is wrong, not that the address is in use.
- **Server restart during PIN entry:** the challenge is new; the app retries with what was typed, once.
- **Room forgets a member** (it keeps the last 50): the name is no longer reserved there.
- **Ask-to-join under a reserved name from an unknown device:** asks for the PIN before the request is sent
  to members.

## 9. Acceptance criteria

- [ ] A join with a member's profile ID and a different key, and no PIN, is refused and closes no session.
- [ ] A removed member cannot get back in with another member's profile ID.
- [ ] A known device rejoins after a server restart without any prompt.
- [ ] With one-per-IP on, a second browser with the right name and PIN gets in, and the first shows that
      this person joined elsewhere and stays out.
- [ ] With one-per-IP on, a different person from the same IP is still refused.
- [ ] The sixth wrong PIN within 15 minutes is refused with `pin-locked-out`, even if correct; a known
      device of the same person still joins.
- [ ] `admin.json` contains no PIN, and each stored hash has its own salt.
- [ ] After an admin reset of a name, the next join with it is asked to choose a PIN.

## 10. Tests

- **Unit:** every row of section 6, the attempt limits, the device cap, saving and loading.
- **Integration:** challenge and signature over a real socket, including a replayed signature.
- **End to end:** two browser profiles against one server with one-per-IP on.
- **Regression:** passcode, locked room, ask-to-join, history move, admin sign-in.
- **Manual:** PIN entry on a phone.

## 11. Documents to update

`SECURITY.md`, `docs/protocol-events.md`, `docs/USER_GUIDE.md`, `docs/OPERATOR_RUNBOOK.md`,
`docs/TROUBLESHOOTING.md`, `RELEASE_NOTES.md`.

## 12. Choice made: what another browser becomes

- **A. It keeps its own identity and joins the person (chosen).** Chats already in that browser are kept and
  nothing is re-keyed. Others see it as a separate, unverified contact with the same name, as they do today.
- **B. It takes over the first browser's profile ID.** One contact for others, but it only works on a browser
  with no chats of its own, and switching back and forth would raise "device key changed" every time.

The cost of A: someone who guesses a PIN appears under that name as a new unverified contact, with no "key
changed" warning. They do not get the person's chats or groups.

## 13. Decisions

1. Another browser keeps its own identity and joins the person (A in section 12).
2. The PIN is required for everyone.
3. A correct PIN lets a new device into a locked or passcode room the person already belongs to.
4. One PIN per person for the whole server.

## 14. Ready for planning

Yes. Start after the open data-lock pull request is merged, or on top of its branch, because both change the
join path in the app.

## 15. As built

- Two errors were added to section 7: `pin-reset` (told to a session whose name the admin reset) and
  `people-capacity` (the server holds 2000 people; new names are refused rather than old ones dropped).
  `pin-change` and `pin-changed` frames carry requirement 14.
- A removed person is not a remembered member, so requirement 5 frees their name in that room. A browser the
  server has never seen can then use it as a new person, as before this change. Requirement 8 holds for every
  browser that is theirs.
- A name is held per room (requirement 5), so someone's second browser can make a separate person by joining
  a room that has never seen them. It is gathered into the first the first time it gives the right PIN.
- A server-only rollback to protocol 3 is no longer possible (the runbook says so).
