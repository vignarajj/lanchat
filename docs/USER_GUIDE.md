# LAN Chat user guide

LAN Chat runs in your browser without an account. Your phone or computer must be on the **same network** as the computer
running LAN Chat. Only join trusted rooms. Display names are self-selected. Compare device codes before sharing private information.

> This guide follows version 0.14.0. 0.13.0 has the earlier layout. On 0.13.0 the host must set `LINK_PREVIEWS=off` to disable automatic site requests.

Narrow screens put games, polls, developer tools and draft improvement under **+ (More actions)** when available.
A refused send keeps your draft. If the waiting list is full, reconnect before sending again.

Link cards show the site locally. If your host enables rich previews, **Get link preview** shares the web address and query
with the host and website. Skip this for private links. Receivers can see the full link you send, including its fragment.

Timed messages cannot be saved to notes, quoted or reacted to, even after turning the timer off. Someone can still make
a manual copy. Existing notes, downloads and older backups remain on their devices.

## Personalise the workspace

Pause the animated background beside the theme buttons on the join screen or turn off **Settings → Appearance → Animate backgrounds**. Your choice stays in this browser. The device’s reduced motion preference takes priority.

On a computer, the left rail switches between chats, groups, people, files, notes and settings. In Chats, collapse a section by clicking its heading. Pinned conversations appear only once. Use **+** by Groups or Direct messages to start a conversation. **Ctrl+K** or **⌘K** focuses search. Tap the conversation name for group members or a contact’s shared files. On phones use the back arrow to return to the list.

In **Settings → Appearance**, choose light, dark or system mode. Pick a palette to set the sidebar and primary colour together. To change just the primary colour, use the picker or paste a six-digit hex value such as `#007C66`. Set message size, compact spacing and desktop sidebar previews independently. **Reset workspace** restores the palette and layout while keeping your light or dark mode. These choices stay in this browser.

![Appearance settings with the Lagoon palette and larger messages](screenshots/appearance.png)

## 1. Open the app

Open the exact HTTPS link from your host. A trusted hostname opens without installing anything. If it shows a certificate warning, stop and contact the host. Keep using the same address to see your existing history.

**The following installation steps apply only if your host uses a local certificate**, typically at an address like `https://192.168.1.20:8443`.

**Verify the address and certificate with your host through a separate channel before installing it.** Trusting a local authority can affect other sites. If you cannot verify it, stop and contact the host.

The first time, the browser may warn that the connection is not private ("Not
secure"). That is because the server uses its own certificate. To remove the
warning, install the certificate once on each device. The start screen has it:
open **Browser says "Not secure"? Install the certificate**, press **Download
the certificate** (or open the same address with `/lanchat.crt` on the end), then:

- **Mac:** open the file and add it to the login keychain. In Keychain Access,
  double-click the entry that starts with "LAN Chat local authority", open Trust, and set Secure Sockets
  Layer (SSL) to Always Trust.
- **Windows:** open the file, choose Install Certificate, Current User, then
  "Place all certificates in the following store" and pick Trusted Root
  Certification Authorities. Finish, then Yes.
- **iPhone / iPad:** allow the download, then Settings → Profile Downloaded →
  Install. After that, Settings → General → About → Certificate Trust Settings,
  and turn on the entry that starts with LAN Chat local authority.
- **Android:** Settings, search for "CA certificate", choose Install anyway, and
  pick the file from Downloads.
- **Firefox** keeps its own list: Settings → Privacy & Security → View
  Certificates → Authorities → Import.

Only do this for a server you trust. Then restart the browser and reload the page.

## 2. Find a room

Everyone chats inside a **room**. Rooms are
made by your **admin**, the person who looks after this server.

Type **Your name** first. Then use whichever applies:

| You have | Do this |
|---|---|
| A QR code or invite link | Scan or open it. The code is already filled in. Press **Join room**. |
| A room you were in before | Tap it under **Recent rooms**. This browser keeps the last four; press the cross to forget one, along with the people listed for it. |
| A 6-character room code | Type it in **Room code** and press **Join room**. |
| Neither, but the room is listed | Under **Nearby rooms**, press **Ask to join** and wait to be let in. |
| Neither | Ask your admin for a code. |

<img src="screenshots/join-phone.png" width="280" alt="Join a room with your name and a six-character code"> <img src="screenshots/join-phone-certificate.png" width="280" alt="Certificate help and trust guidance">

**Why don't I see any room?** Rooms are private by default. A room appears under
**Nearby rooms** only after the admin shows it there, and while someone is in
it. The list shows the room's name and head count, never its code or who is
inside.

**Waiting to be let in.** Anyone already in the room can press **Let in** or
**Decline**. A request waits for 2 minutes. If you are declined, wait 5 minutes
before asking that room again.

You only need approval when you use **Ask to join**. With a code or link you go
straight in, unless the admin has set a passcode or locked the room.

### Your PIN

The first time you join under a name, the app asks you to **choose a 6-digit PIN** and type it twice. The browser
you are on then gets in without it.

<img src="screenshots/join-phone-pin.png" width="280" alt="Joining under a name that is taken, with the field for its 6-digit PIN">

To join from another browser or device, type the **same name** and the room code, then **your PIN**. You are moved
there: the browser you were using says the room was opened elsewhere and stays out until you choose **Use here**.
Each browser asks for the PIN only once. Your chats stay in the browser they are in (to bring them over, use
**Settings → Move to another device**), and others see the new browser as a new device to verify.

The PIN also lets you into a locked or passcode room you already belong to. Change it under **Settings → Your PIN**.
Forgotten it? Ask your admin to reset your name, then choose a new one. After five wrong tries, wait 15 minutes; the
browsers you already use still work.

## 3. Start chatting

If a name is taken, enter its PIN if it is yours; if not, select **Join as** with the suggested name or type another one. Each browser profile has its own identity. Rejoining from another tab in the same profile moves the session there.

**Verify a sender.** Both people open **People → Verify device** beside each other’s name. Compare all eight groups in person or over a trusted call. If they match, each person selects **Codes match**. The shield marks messages signed by that device. If a device changes, use **Review device change** and compare again. Stop if the codes differ.

**Keep history safe.** Messages, files and notes are encrypted automatically in this browser. Use the same browser profile and address to return. An export asks for a passphrase. You need it to import the file, and it cannot be recovered. **Save without encryption** makes a file anyone can read. Imported messages that were waiting to send require a manual retry.

**Lock the app.** Anyone who sits down at your open browser can read your chats. To stop that, turn on **Settings → App lock** and choose a passphrase of at least 10 characters. The app then asks for it each time it opens, and locks by itself after 15 minutes without use. You can change the time, or press **Lock now**. While it is locked you are offline, and messages sent to you wait on the sender's device. Locking stops a file that is still moving, signs you out of the admin page and drops an announcement you pinned. If you forget the passphrase, the only way on is to erase the chats in this browser, so export a backup first.

![App lock settings, with Lock now and the time without use](screenshots/app-lock-desktop.png)

**One person:** open **People** and press **Message** next to their name (on a phone, the speech bubble). Type in
the **Message** box and send. Your conversations stay under **Chats**.

![The People screen, with Send files and Message buttons next to each person](screenshots/people-desktop.png)

People who have been in the room stay on the list, marked **Offline**, while they
are away. You can still send them a message; files need them to be online.

**A group:** open **People** and press **New group**. Pick the people who are
online now (**Select all** picks everyone shown; with many people, type to
find someone). Anyone can be away later: the group carries on, and people who
come back are brought up to date from whoever has what they missed. No one
hosts it, so it does not end when the person who made it leaves.

Open **Group info** (press the group's name at the top of the chat) to add a
picture, change the name or write a description. Anyone in the group can change
them; the latest change is kept and everyone is told in the chat. Removing the
group's chat (the bin) leaves the group: the others are told, and it does not
come back for you.

![Group conversation, pinned chat and unsent draft](screenshots/workspace.png)

## 4. In a chat

Write in the **Message** box. **Enter** sends; **Shift + Enter** starts a new
line. The **Aa** button shows or hides the formatting bar: bold, italic,
underline, strikethrough, heading, bulleted and numbered lists, quote, code,
left, centre and right alignment, links, clear formatting and undo. On a phone,
swipe the bar sideways for more. Inside a list, quote or code block, **Enter**
starts a new line; press the send button, or **Ctrl + Enter** (**⌘ + Enter** on
a Mac). Pasted text arrives without its old formatting.

**Code and logs.** A code block in a message has **Copy**, which takes the code
exactly as written, and **Wrap**, which switches between wrapping long lines
and scrolling sideways. You can also type code: put it between backticks, or
between two lines of ``` (add a language after the first, such as ```sh).
While a ``` is open, **Enter** starts a new line. Code is highlighted when the
language is named, and for JSON, diffs and scripts that start with `#!`.

If you paste more than 60 lines or 4 KiB, you are asked whether to **Send as a
file** or **Paste as text**. A text message can contain up to 32 KiB of UTF-8 text. Choose the file option for longer logs.

**Reading files.** **Open** on a text, code, log or diff file shows it with line
numbers, with **Wrap** and **Copy all**. Added and removed lines of a diff are
tinted. Files over 1 MiB can only be saved.

**Finding a message.** Type two or more characters in the search box above your
chats. Matching messages are listed under matching names; choose one to open
the chat there. The search stays on your device.

**Developer tools.** The **{ }** button under the message box opens a panel to
format or minify JSON, decode a JWT (its signature is not checked), encode or
decode Base64 and URLs, and convert Unix times and dates. **Put in message**
adds the result as a code block. Nothing is sent until you send the message.

![A JavaScript message with Wrap, Copy and Save controls](screenshots/chat-desktop.png)

**Explain.** If AI assist is set up with a model on this device, code blocks and
the developer tools have **Explain**. It reads the last 4,000 characters of
that text and shows an answer only to you. It is not offered with a cloud model.

| To | Do this |
|---|---|
| Send a file or photo | Press the paperclip, or **Send files** beside a person under People (on a phone, the paperclip there). You can also drop files onto a chat or a person, or paste into a chat. Choose **Accept** within 5 minutes for direct transfers or 1 minute for a group. Phones have a 100 MiB limit and groups a 25 MiB limit. Desktop capacity depends on browser storage. An admin can lower the limit. |
| Send several files, or to several people | Choose the files, tick the people, press **Send**. Each person is asked once for the whole list and accepts or declines for themselves. |
| Notice a file while you are in another tab | The tab title shows who is sending. On a computer, turn on **Settings → Alerts** for a browser notification. |
| Find a file again | Open **Files**: everything sent and received, newest first, with **Save** and **Remove**. Remove deletes it from this browser only. |
| Open or keep a received file | **Open** shows pictures, PDFs and Markdown. **Save** downloads it. |
| Answer one message | Press the arrow under it. Its first line is quoted above what you type; send as usual. |
| React to a message | Press the smiley under it and pick one. Press the same one again to take it back. Not offered while a disappearing timer is on. Someone on version 0.12 sees a short message instead. |
| Send emoji or a sticker | Press the smiley, then **Stickers**: faces, notes and a work pack. Under **Notes**, **Write** makes a note with your own words (up to 40 characters). Under **Mine**, make a sticker from your own photo. |
| Make messages disappear | Press the timer: 5 minutes to 7 days. One-to-one chats only. |
| Save a copy of a chat | Press the export button at the top. Files are listed, not included. |
| Delete a chat from your device | Press the bin at the top. |

Up to 100 direct messages can wait in each chat. If the queue is full, the next draft stays editable. Open **People → Retry connection** if a link stalls. A returning group member can catch up on the latest 500 messages from peers who still have them. Files require an active connection. If interrupted, choose **Send again** to restart from the beginning.

## 5. Other things you can do

- **Notes:** the **Notes** tab keeps your own text, code and JSON, and
  **Search notes** finds one by its words. Press the note
  mark on a message, or **Save** on a code block, to keep it there. Notes stay in
  this browser, are never sent, and are not part of **Export all chats**: use
  **Export notes**, and **Import notes** to bring them back. **Clear all history** removes them too.
- **Pin a chat:** press the pin at the top of a chat or group to keep it at the
  top of your list; press it again to unpin. You can pin five.
- **Ask the group (a poll):** in a group, press the poll button under the message
  box, write a question and 2 to 6 choices. Each member has one vote and can
  change it until whoever asked closes the poll. Everyone sees who voted for what.
- **Dice and coin:** the game button also has **Roll a die** and **Toss a
  coin**. The result is sent as a message.
- **Play a game** (tic-tac-toe or connect four): in a chat or group, press the game button under the message box,
  pick the person (in a group) and the game. They press **Accept**, and whoever
  invited moves first. Others in the group can watch. You can leave and come back:
  the board is still there. It is friendly play, not a referee. Games are not
  offered while disappearing messages are on.
- **Status:** press **Add status** under **Chats** to share a photo with the room
  for 24 hours.
- **Invite someone:** press the QR button at the top.
- **Settings:** change your name, picture (a photo or an emoji you pick), theme and PIN; export or import your
  history; move it to another device with a QR code.
- **Leave:** press the exit button, at the top on a phone and at the bottom of the
  menu on a computer.
- **Menu (computer):** the button at the bottom left folds the menu down to icons.

![A group poll with two votes](screenshots/poll-desktop.png)

![A private note in the local editor](screenshots/notes-desktop.png)

## 6. For the admin

**The first time**, open `/admin` on the computer that runs it, for example
`https://localhost:8443/admin`. Choose a passcode of 6 digits. The admin has no
button on the start screen: this address is the only way in. After that you
can sign in from any device; the sign-in lasts for that browser tab.

**Keep the passcode safe: it cannot be recovered.** If it is forgotten, the
server has to be reset, which erases the rooms and settings (not anyone's
chats). See `OPERATOR_RUNBOOK.md`.

Signed in, the admin screen at `/admin` has your rooms and settings. Everyone
else only sees **Join a room** on the start screen. Close the admin screen to
go back to it, and join a room by its code to get the owner controls:

| Section | What you can do |
|---|---|
| Rooms | Add a room (with a new code, or one people already use), rename it, show it in nearby rooms, lock it, set a room passcode, copy its code, delete it. Deleting signs everyone out; chats and files stay on their devices. |
| Name and logo | Replace "LAN Chat" and its icon with your own (PNG, JPEG or WebP). Others see the change when their page next loads. |
| File size | Set the largest file anyone may send: 10, 25, 100 or 500 MiB, 2 GiB, or no limit. People in rooms follow it at once. |
| Names and PINs | Everyone who has a PIN, and in how many browsers. **Reset** one for someone who forgot it: they choose a new PIN the next time. Reset only for someone you know is asking, as the next browser to use the name takes it. |
| Change passcode | Needs the current one. |

![Desktop admin panel with join address, rooms and file limits](screenshots/admin-desktop.png)

Inside a room, a signed-in admin also has the controls under **People**: lock,
passcode, remove someone, pin an announcement, list the room and **Delete
room**. Everyone else sees who the admin is.

## Good to know

- Your chats are saved only in your browser. Clearing browser data deletes them.
  Export anything you want to keep.
- Refreshing the page keeps you in the room, on the same screen.
- A room stays until the admin deletes it, even when it is empty or the server
  restarts.
- Use one tab at a time. Opening LAN Chat again, or joining with your name and PIN elsewhere, moves your seat
  there.

## If something goes wrong

| What you see | What to try |
|---|---|
| The page does not open | Check you are on the same Wi-Fi as the server, and that the address starts with `https://`. |
| "Couldn't reach the room server" | Install the certificate (step 1), then reload. |
| "There is no room with that code" | Check the code. The admin may have deleted the room. |
| The room is full or closed | The room has no space left, or the admin locked it. |
| "This name is taken here" | If the name is yours from another browser, enter your PIN. If not, pick another name. |
| "Too many wrong PINs" | Wait 15 minutes, or use a browser you have joined from before. |
| "Can't reach the room server" | People already connected carry on chatting. The app keeps trying and joins again by itself when the server is back; **Try now** tries at once. |
| "Cannot connect to …" or "No direct link from this device is opening" | Try **People → Retry connection** first. If it stays disconnected, quit the browser completely and reopen it. Check it may use the local network (Mac, iPhone, iPad: **Privacy & Security > Local Network**; Windows: allow it through the firewall on private networks). Turn off any VPN and use the same Wi-Fi. |
| A file was not received | Send it again, and accept it within 5 minutes (1 minute in a group). |

### Send a diagnostics file

If something went wrong, do this on the device where it happened, soon after:

1. **Settings** > **Save diagnostics**. If you cannot get into a room, the button is under the join form.
2. Send the `lanchat-diagnostics-….json` file to whoever runs the server, and add one line: what you did,
   what you saw, and about what time.

The file holds the app and server versions, your browser and system, how each connection stands and what
kind it is, counts of messages and files by state, and the last 200 connection events and error codes,
with their times. It holds no message text, no names, no room codes and no network addresses. Nothing is
sent by the app itself: the file only leaves the device if you send it. It is plain text, so you can read
it first.

## For the person running the server

In the project folder, once:

```sh
pnpm install --frozen-lockfile
pnpm gen:certs
```

Each time:

```sh
pnpm --filter @lanchat/app build
pnpm start
```

The first time, open `https://localhost:8443/admin` on that computer, choose
the 6-digit passcode, and make your rooms there.

Share `https://<this computer's network address>:8443`. Anyone on your network
who has the address can open the app. Press Ctrl+C to stop. The generated server certificate lasts 365 days. The installed service checks daily and renews it when 30 days or fewer remain or an address is missing. For a manual start, run `bash scripts/gen-certs.sh --if-needed` before starting the server. See the [operator runbook](OPERATOR_RUNBOOK.md).
