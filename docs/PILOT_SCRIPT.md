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

Use an isolated, trusted Wi-Fi network. Keep the team service running separately. Use Node.js 26 or newer and a free test port on the host. This example uses 18444. The loopback-only Egolite server cannot accept connections from other devices.

1. Download the **lanchat** artifact from the selected CI run. Unzip it into a new folder and open a terminal there. Check the tarball name and digest against the verify job. Stop on any mismatch. The folder should contain one tarball and `SHA256SUMS`.

   ```sh
   shasum -a 256 -c SHA256SUMS &&
     mkdir candidate &&
     tar -xzf lanchat-*.tar.gz -C candidate --strip-components=1
   ```

2. After successful extraction, start the isolated host in the same terminal. Keep these test folders separate from existing certificates and messages. Record the build identifier and certificate fingerprint.

   ```sh
   cd candidate
   cat BUILD.json
   export PORT=18444 DATA_DIR="$PWD/data" CERT_DIR="$PWD/certs" STATIC_DIR="$PWD/app/dist"
   export LINK_PREVIEWS=off ONE_USER_PER_IP=on AI_ORIGINS=""
   bash scripts/gen-certs.sh --if-needed &&
     openssl x509 -in "$CERT_DIR/ca.pem" -noout -fingerprint -sha256 &&
     node server.mjs
   ```

3. Use the host's Wi-Fi address from the startup output. On each device verify the certificate from `https://<address>:18444/lanchat.crt` against the host fingerprint through a separate channel before trusting it. Follow the [user guide](USER_GUIDE.md). A trusted local authority can affect other websites. Stop if verification is unavailable or the browser still warns after setup.
4. On the host open `https://localhost:18444/admin`, set a test passcode and create a room. Give each participant a different name. Prepare a sample photo and a 500 MB test file. Record the file's SHA-256 digest.

## Part of it by script, with an Android phone on USB

`pnpm pilot:android` runs the ten steps with your phone as **Phone**, while this computer plays **Server** and
**Laptop** in headless Chrome against a throwaway server. It takes about 10 minutes. It locks the phone,
sends it to the home screen and turns its Wi-Fi off and on by itself.

The optional script runs from a separate source checkout and uses that checkout's certificate. Verify it separately. The packaged pilot certificate will not automatically work there. Allow USB debugging on the test phone, plug it in, open Chrome and join the same Wi-Fi as this computer. Watch for the unlock prompt.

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
| 7 | 20–22 | Laptop sends the 500 MB file to the server, and a small file to the group. | Both finish. Compare the saved file using `shasum -a 256` or `sha256sum` against the original digest. |
| 8 | 22–25 | Turn the phone's Wi-Fi off. Others keep chatting. After 1 minute, turn it on. | The phone reconnects by itself and gets what was sent to the group. |
| 9 | 25–28 | Stop the test server (Ctrl+C). Send messages between laptop and phone. Wait 1 minute. Run `node server.mjs` again in the same terminal and folder. | Messages still move while it is down and the warning clears automatically. |
| 10 | 28–30 | Close the laptop's tab, open the address again and tap the room under **Recent rooms**. | It is back in the room with its chats and the group. |

## After the session: app lock and backups (about 5 minutes)

Do these on the phone, and on the iPhone if you have one. Use a test passphrase.

| # | Do this | It passes when |
| --- | --- | --- |
| A | **Settings > App lock**, choose a passphrase. Press **Lock now**. | Only the passphrase screen shows. A wrong one is refused; the right one opens the chats and returns to the room. |
| B | Set the time without use to 1 minute. Lock the phone for 2 minutes, then return to the browser. | It asks for the passphrase before any chat is seen. |
| C | While it is locked, send it a message and a small photo offer from the laptop. Unlock it. | The message arrives within 30 seconds. The photo needs sending again if it was not accepted. |
| D | Open the photo from step 6 after unlocking. | It opens. |
| E | **Settings > Export all chats** with a passphrase. Move the file to the laptop and import it there in a private window. | The import asks for the passphrase and adds the chats. |

## What to send back

1. On **every** device: **Settings > Save diagnostics**. Phones can send their file to the server computer
   through LAN Chat itself.
2. Review the diagnostics before sharing privately. Keep raw files out of public issues. Include the build identifier and tarball digest in the report.
3. This table with pass or fail, what you saw for each fail, and each device's model and OS version.

The diagnostics files hold no messages, names, room codes or addresses. Check `certificateDaysLeft` in one:
it should be in the hundreds.

**The pilot passes** when no message or file was lost and every device came back by itself, without a reload.
Anything else is a defect to fix, then repeat the failed steps.

After collecting evidence, stop the test process with Ctrl+C. Remove only the pilot authority from the test devices when the pilot ends. Never share the CA private key or the test server's data folder.
