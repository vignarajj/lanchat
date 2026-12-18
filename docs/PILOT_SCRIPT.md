# Pilot script: 30 minutes on real devices

One session on your own network, then send back the results. Readiness is decided from them.

## Who needs which device

| Name here | Device | Browser | Needed? |
| --- | --- | --- | --- |
| **Server** | the Mac (or Linux computer) that runs LAN Chat; it is also a user | Chrome or Edge | yes |
| **Phone** | a real Android phone | Chrome | yes |
| **Laptop** | a second computer | Chrome, Edge or Safari | yes |
| **iPhone** | a real iPhone | Safari | if you have one |

One person can hold all of them. All must be on the same Wi-Fi.

## Before the session (about 15 minutes)

1. On the server: `pnpm install`, `pnpm gen:certs`, `pnpm --filter @lanchat/app build`, `pnpm start`.
   Note the server's address (`ipconfig getifaddr en0` on a Mac, `hostname -I` on Linux).
2. On each other device open `https://<address>:8443/lanchat.crt` and install the certificate (steps in the
   user guide, section 1). Then open `https://<address>:8443`: there must be **no browser warning**.
3. On the server open `https://localhost:8443/admin`, choose a passcode if asked, make a room. People who join use a different name each (the same name in a room is refused).
4. Have ready: a photo on the phone, and a file of about 500 MB on the laptop.

## Part of it by script, with an Android phone on USB

`pnpm pilot:android` runs the ten steps with your phone as **Phone**, while this computer plays **Server** and
**Laptop** in headless Chrome against a throwaway server. It takes about 10 minutes. It locks the phone,
sends it to the home screen and turns its Wi-Fi off and on by itself.

Before: allow USB debugging on the phone, plug it in, open Chrome on it, join the same Wi-Fi as this computer
and install the certificate (step 2 above). Watch the output: if the phone needs a PIN, it asks you to unlock it.

It writes `results.md` and the diagnostics files to `e2e-output/pilot-android/`. If the script is killed by
force while the phone's Wi-Fi is off, turn it back on by hand.

It does **not** replace the session: no QR scan, no second computer, no iPhone, no real photo from the phone
(the file chooser is opened and closed; the script supplies the picture), and `Server` and `Laptop` share one
machine.

## The session

Write **pass** or **fail** for each step, and the time if it fails. After any failure, **do not reload**:
wait two minutes first and write down whether it recovered by itself.

| # | Minute | Do this | It passes when |
| --- | --- | --- | --- |
| 1 | 0–4 | Every device joins: scan the QR code (server's screen) on the phones, type the code on the laptop. | **People** on every device shows all the others, connected, within 30 seconds. |
| 2 | 4–7 | Phone and laptop send each other five messages, one of them a few lines of code in ``` marks. | All arrive in order; the code has **Copy**. |
| 3 | 7–10 | Lock the phone for 2 minutes. Send it two messages from the laptop. Unlock. | Both arrive within 30 seconds. (An iPhone's sender may see "Not delivered" until Safari wakes.) |
| 4 | 10–14 | Server makes a group with everyone. Each device sends one message. | Everyone sees every message. |
| 5 | 14–17 | Phone goes to its home screen. Others send three group messages. After 2 minutes, phone returns. | The phone shows all three. |
| 6 | 17–20 | Phone sends the photo to the laptop, choosing it slowly (at least 30 seconds in the picker). | Accept appears, the photo arrives and opens. |
| 7 | 20–22 | Laptop sends the 500 MB file to the server, and a small file to the group. | Both finish and **Save** gives the whole file. |
| 8 | 22–25 | Turn the phone's Wi-Fi off. Others keep chatting. After 1 minute, turn it on. | The phone reconnects by itself and gets what was sent to the group. |
| 9 | 25–28 | Stop the server (Ctrl+C). Send messages between laptop and phone. Wait 1 minute. `pnpm start`. | Messages still move while it is down; the warning goes by itself. |
| 10 | 28–30 | Close the laptop's tab, open the address again and tap the room under **Recent rooms**. | It is back in the room with its chats and the group. |

## What to send back

1. On **every** device: **Settings > Save diagnostics**. Phones can send their file to the server computer
   through LAN Chat itself.
2. All those files.
3. This table with pass or fail, what you saw for each fail, and each device's model and OS version.

The diagnostics files hold no messages, names, room codes or addresses. Check `certificateDaysLeft` in one:
it should be in the hundreds.

**The pilot passes** when no message or file was lost and every device came back by itself, without a reload.
Anything else is a defect to fix, then repeat the failed steps.
