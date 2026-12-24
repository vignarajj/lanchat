# Install LAN Chat (macOS or Linux)

One computer runs the server; everyone else only needs a browser. No `sudo` is needed for the server.

## You need

- **Node 26 or newer** (`node -v`), `bash`, `openssl` and `curl`. macOS has the last three already.
- A computer that stays on and awake, on the same network as the people.
- **A fixed address for it** (reserve one in your router). Browsers keep chats per address, so a server that
  moves to a new address looks empty to everyone until it moves back.

## 1. Get it running

The [workspace screenshots](../README.md#a-look-at-it) show the source build on `main`. The published npm package and release archive are currently 0.13.0. To prevent automatic link requests on that release, set `LINK_PREVIEWS=off` before starting the server or installing the service.

**The short way, from npm.** One command starts the server; your data and certificates are kept in `~/.lanchat`
(`lanchat where` shows the folders), so upgrading never touches them:

```sh
npx lanchat-wifi                 # try it: runs until you press Ctrl+C
npm install -g lanchat-wifi      # or install it once; the command is then `lanchat` ...
lanchat service install          # ... and keep it running (starts at login, comes back by itself)
```

`lanchat service status`, `lanchat service logs` and `lanchat service uninstall` do what they say, and
`lanchat admin status` / `lanchat admin set-passcode` manage the admin passcode from the terminal. A service needs a
global install (`npx` unpacks into a cache that is cleaned up). After `npm install -g lanchat-wifi@latest`, run
`lanchat service install` again so the service picks up the new version. Then go to "2. Set it up"; the steps below in this section are
for a release file or the source, where you choose the folders yourself.

**From a release file or the source:**

From a release file (`lanchat-<version>.tar.gz`; check it first with `shasum -a 256 -c SHA256SUMS`):

```sh
tar -xzf lanchat-<version>.tar.gz
cd lanchat-<version>
```

For the source build, use Node.js 26 or newer and pnpm 12.21.0. Start in a fresh folder.

```sh
git clone --branch main https://github.com/vignarajj/lanchat.git lanchat-main
cd lanchat-main
pnpm install --frozen-lockfile
pnpm --filter @lanchat/app build
```

Then, the same for both. Keep the server's data outside the program folder, so updates keep it. **Put this
line in your shell profile too** (`~/.zprofile` on macOS, `~/.profile` on Linux): every command below, and
any later `install`, must see the same folders, or the server starts empty with a new certificate.

```sh
export DATA_DIR="$HOME/lanchat/data" CERT_DIR="$HOME/lanchat/certs"
```

```sh
bash scripts/service.sh install
```

This makes the certificates, starts the server, and keeps it running: it starts when you log in and comes
back by itself if it stops. It ends by printing the server's health. To run it only while a terminal is
open instead: `bash scripts/run-server.sh`.

- **macOS:** if asked whether `node` may accept incoming connections, allow it. In System Settings, stop
  the computer sleeping while it is plugged in.
- **Linux:** to start at boot with nobody logged in, `sudo loginctl enable-linger $USER`. Open the port if
  there is a firewall: `sudo ufw allow 8443/tcp`, or `sudo firewall-cmd --permanent --add-port=8443/tcp`
  and `sudo firewall-cmd --reload`.

## 2. Set it up

1. On the server computer open `https://localhost:8443/admin`, choose a 6-digit passcode, and make your
   rooms there. The passcode cannot be recovered. The main page only joins a room; it has no Admin or
   Create button, so keep this address.
2. Find the server's address: `ipconfig getifaddr en0` (macOS) or `hostname -I` (Linux).
3. On **each** other device, once: open `https://<address>:8443/lanchat.crt` and verify the certificate with the host over a separate channel before installing it
   ([user guide, step 1](USER_GUIDE.md#1-open-the-app)). Then open `https://<address>:8443`. There should be
   no warning.

### Trying it alone

By default the server lets one device be one person in a room, so a second name from the same computer (another
browser, another profile) is refused with "This computer or phone is already in this room under another name".
To try it by yourself with two browsers, install with the check off, and turn it back on for real use:

```sh
ONE_USER_PER_IP=off bash scripts/service.sh install    # to try it alone
bash scripts/service.sh install                          # back to the default
```

## 3. Check and look after it

```sh
bash scripts/service.sh status   # running? what does /health say?
bash scripts/service.sh logs
node scripts/backup.mjs create --out "$HOME/lanchat/backups"
```

The backup contains the certificate authority's private key: keep it as private as the server.

**Update:** unpack the new version, then in the old folder `bash scripts/service.sh uninstall`, and in the new
one `bash scripts/service.sh install`. Devices need nothing.

Something wrong: [TROUBLESHOOTING.md](TROUBLESHOOTING.md). More on certificates, the service and backups:
[SERVER_OPERATIONS.md](SERVER_OPERATIONS.md).
