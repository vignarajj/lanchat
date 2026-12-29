# Troubleshooting

Start on the server: `bash scripts/service.sh status`. From any device, `https://<address>:8443/health` should
show `"ok":true`. Then find what you see below.

## Opening the app

If the layout differs from the [screenshots](../README.md#a-look-at-it), check the version at `/health`: the screenshots show 0.14.0 and newer. Reload all open clients after a server update.

| What you see | Likely cause | What to do |
| --- | --- | --- |
| Connection refused | No service listening at this address and port | Check the server window and the URL it printed. A localhost-only preview cannot accept Wi-Fi connections. Installing a certificate cannot start the server. |
| Warning on a managed hostname or HTTP 421 | Wrong name, DNS answer or incomplete certificate chain | Use the configured name and port. Have the operator [verify hostname setup](INSTALL.md#trusted-hostname). Do not install a local certificate. |
| Browser warns the connection is not private in local IP mode | The certificate is not installed on this device | Verify the address and certificate with the host separately before installing `https://<address>:8443/lanchat.crt`. On iPhone also turn on full trust (user guide, step 1). |
| The same warning in local IP mode on a device that was fine | The server certificate ended, or the server's address changed | On the server: `bash scripts/gen-certs.sh --if-needed`. The running server takes the new one within 10 minutes. Devices need nothing. |
| Page does not load on any other device | Server stopped, wrong address, or a firewall | Check `status` on the server, the address, and the firewall rule in [INSTALL.md](INSTALL.md). |
| Loads on some devices, not this one | Different or guest Wi-Fi, or a VPN | Join the same network; turn the VPN off. |
| "This page is out of date" or "The server was updated" | The server was updated | Reload. |
| Firefox shows a certificate error with no way past it | The device trusts another LAN Chat authority with the same name, from a server set up before 0.14.0 | Remove the old "LAN Chat local authority" from the device's trusted certificates, or install the authority of this server. |

## Joining

| What you see | Likely cause | What to do |
| --- | --- | --- |
| "Couldn't reach the room server" | Server stopped, or the certificate is not trusted | Check `status`; install the certificate; reload. |
| "There is no room with that code" | Typo, or the room was deleted | Ask the admin for the code. |
| "This room is locked" or a passcode question | The admin set it | Ask the admin. |
| "This name is taken here" | Someone in the room has a PIN under that name | If it is you, enter your PIN. If not, use the suggested name. |
| Name already in use | Another profile is using that name | Use the suggested name or return to the original browser. |
| "Too many wrong PINs" | Five wrong tries for that name, or twenty from one address | Wait 15 minutes, or use a browser already joined from. |
| iPhone offers "Use Strong Password?" on a PIN field | iOS treats every hidden field as a new password | Tap ×, then type your 6 digits. |
| PIN forgotten | It cannot be recovered | The admin resets the name at `/admin` → Names and PINs. |
| "The admin reset your name" | What it says | Choose a new PIN. |
| "This browser could not prove who it is" | A stale page | Reload. |
| "The server cannot take any more names" | 2000 people are saved | The admin resets names no longer used. |
| One session per IP | The operator enabled a shared-address restriction | Changing names will not help. Ask the operator to set `ONE_USER_PER_IP=off` and restart. |
| Device key changed | A browser profile has a different key | Confirm the change independently, then compare codes under People. Stop if they differ. |
| Could not verify connection | An older client may still be open | Close old tabs and reload both devices. Keep site data intact. |
| "This room was opened in another tab or on another device" | Only one seat per person | Use that one, or choose **Use here**. |
| Admin passcode forgotten | It cannot be recovered | Stop the server, run `node server.mjs admin reset` (source: `pnpm admin reset`). Rooms, settings and PINs are erased; chats on devices stay. |

## Chatting and files

| What you see | Likely cause | What to do |
| --- | --- | --- |
| People listed but never connected, on every device | Devices cannot reach each other: "client isolation" on the Wi-Fi, a guest network, a VPN, or two separate networks | Turn client isolation off, put everyone on one network, turn VPNs off. Messages go device to device, not through the server. |
| One device connects to nobody while the others connect to each other | That browser is kept off the local network, or has stopped working with it after running for a long time | First try **People → Retry connection**. If the link still fails, quit the browser completely and reopen it. Check it under **Privacy & Security > Local Network** (Mac, iPhone, iPad) or allow it through the firewall (Windows). If it still fails, restart the computer. |
| "Can't reach the room server" banner | Server stopped or the network blinked | People already connected keep chatting. It clears by itself; **Try now** tries at once. |
| A message stays in the editor | The queue is full or the browser could not save it | Check storage and reconnect. Each direct chat holds up to 100 waiting messages. Export chats and notes before clearing browser data. |
| A file transfer was interrupted | A device went offline | Reconnect and choose **Send again**. The transfer restarts from zero. |
| "Waiting for …" under a message | That person is away | Nothing: it goes when they are back. |
| "Not delivered" to someone on an iPhone | Safari was asleep in the background | Ask them to open the app; send again if it stays. |
| A file is never offered or not received | Not accepted within 5 minutes (1 in a group), or the person went away | Send it again while both are on screen. |
| A file is refused for its size | Over 100 MB to or from a phone, 25 MB in a group, or the admin's limit | Send a smaller one, or use two computers. |
| Old chats are gone | Browser data was cleared, another browser or profile, or a different address for the server | Use the same address and browser. Import an export file if you have one. |
| "LAN Chat is locked" | The app lock is on in this browser | Enter the passphrase. It cannot be recovered: **Forgot it?** erases the chats in this browser. Import a backup afterwards if you have one. |
| The app lock will not turn on because of large files | Files from an older version are not encrypted yet and space is short | Free some space on the device, or remove large files under **Files**, then try again. |
| "There is not enough space to finish the upgrade" | Converting stored chats needs some free space | Free space and reload. Nothing is lost; do not clear the browser data. |
| An export will not open | Wrong passphrase, or the file was changed | Use the passphrase chosen when it was saved. There is no other way to open it. |
| Warning that storage may not last | The browser has not promised to keep the data | **Settings > Export all chats** now and then. |

## The server

| What you see | Likely cause | What to do |
| --- | --- | --- |
| `EADDRINUSE` in the log | Something already uses the port (often a second copy) | Stop it, or install with `PORT=8444`. |
| Server will not start and names a damaged settings file | `data/admin.json` is broken | Restore a backup, or `admin reset`. |
| Admin screen warns about the certificate | It is ending or misses an address | `bash scripts/gen-certs.sh --if-needed`. |
| Stops when the computer sleeps or you log out | Sleep, or a user service without lingering | Stop sleep; on Linux `sudo loginctl enable-linger $USER`. |

## Still stuck

On the device where it happened: **Settings > Save diagnostics** (under the join form if you cannot join).
Send that file, what you did, what you saw, the time, and the last lines of `bash scripts/service.sh logs`.
The file holds no messages, names, room codes or addresses; the server log may show addresses, so read it
before sending.
