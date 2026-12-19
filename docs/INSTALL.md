# Install LAN Chat (macOS or Linux)

One computer runs the server; everyone else only needs a browser. No `sudo` is needed for the server.

## You need

- **Node 26 or newer** (`node -v`), `bash`, `openssl` and `curl`. macOS has the last three already.
- A computer that stays on and awake, on the same network as the people.
- **A fixed address for it** (reserve one in your router). Browsers keep chats per address, so a server that
  moves to a new address looks empty to everyone until it moves back.

## 1. Get it running

From a release file (`lanchat-<version>.tar.gz`; check it first with `shasum -a 256 -c SHA256SUMS`):

```sh
tar -xzf lanchat-<version>.tar.gz
cd lanchat-<version>
```

Or from the source (also needs pnpm):

```sh
pnpm install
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
3. On **each** other device, once: open `https://<address>:8443/lanchat.crt` and install the certificate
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
