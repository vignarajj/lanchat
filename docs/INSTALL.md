# Install LAN Chat (macOS or Linux)

One computer runs the server; everyone else only needs a browser. No `sudo` is needed for the server.

## You need

- **Node 26 or newer** (`node -v`), `bash`, `openssl` and `curl`. macOS has the last three already.
- A computer that stays on and awake, on the same network as the people.
- **A fixed address for it** (reserve one in your router). Browsers keep chats per address, so a server that
  moves to a new address looks empty to everyone until it moves back.

## Trusted hostname

The updated source supports access without per-device certificate installation. Use this path for teams with a domain and managed DNS. The published 0.13.0 package predates this option. The default installation below still works with a local authority.

1. Reserve the host IP. Point a name you control, such as `chat.example.com`, to that private IP in your LAN DNS. Confirm that the server and phones on Wi-Fi resolve it. Keep port 8443 private and do not forward it from the internet.
2. Obtain a publicly trusted certificate for that DNS name. [ACME DNS-01](https://letsencrypt.org/docs/challenge-types/#dns-01-challenge) proves control with a public TXT record while the chat host stays private. Configure automatic renewal with your issuer. A public certificate can disclose the hostname through certificate transparency.
3. Use a separate directory readable only by the service account. Place the full PEM chain (leaf first) in `cert.pem` and its matching private key in `key.pem`. Keep the key off client devices and out of Git. The app checks the DNS name and dates at startup and on reload. Browsers validate the trust chain.
4. Before changing an existing address, export any history you need on each device. A new origin has separate browser storage, credentials and settings. Keep the same server `DATA_DIR` for rooms and admin settings. Stop the old server before starting another with the same data.
5. From a built source checkout with dependencies installed, use the following example. Replace the name and directories with yours.

```sh
export LANCHAT_HOSTNAME=chat.example.com
export CERT_DIR="$HOME/lanchat/managed-tls"
export DATA_DIR="$HOME/lanchat/data"
export PORT=8443
pnpm start
```

Before `pnpm start`, check the setup with the same exports:

```sh
pnpm check:hostname
```

In an unpacked release, run `node scripts/check-hostname.mjs`. It confirms that the name leads to this computer on a private address, that the key file is private, and that a browser with only the public authorities will accept the certificate. It says what to correct for each failure. It does not test your phones or the router: open the address on one phone as well.

For a persistent installation, run `bash scripts/service.sh install` instead of `pnpm start` with the same exports. Keep those exports for status checks. The service skips local certificate generation in this mode. Deploy renewed files in the same paths. The server checks every ten minutes and keeps its previous certificate if the replacement fails validation.

On the host, open `https://chat.example.com:8443/admin`. Check `https://chat.example.com:8443/health` from a second device without ignoring TLS warnings. Share the hostname QR and verify a two-device chat. In this mode IP and localhost URLs are rejected, and `/lanchat.crt` is disabled. If you see a warning, check the DNS answer, full chain, hostname and expiry. Do not ask people to bypass it.

To switch back, stop the hostname instance, unset `LANCHAT_HOSTNAME`, restore the original `CERT_DIR` and restart with the same data directory. Reinstall the service with the restored environment if applicable.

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

Use two browser profiles with distinct names. The updated source allows them to share an IP by default. Set `ONE_USER_PER_IP=on` only if every participant has a distinct address. Older installations can set `ONE_USER_PER_IP=off` explicitly.

Before upgrading, read the [storage and rollback instructions](OPERATOR_RUNBOOK.md#5-upgrade-and-rollback).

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
