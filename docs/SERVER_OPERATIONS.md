# Running the server: certificates, the service, backups

For whoever looks after the computer that runs LAN Chat. The certificate, service and backup steps are tested on macOS; the service is also
rehearsed on Linux (systemd) in CI. See "What was and was not tested" at the end.

## 1. Certificates

`pnpm gen:certs` (or `bash scripts/gen-certs.sh` in a release bundle) makes two things in `certs/`:

| File | What it is | Lasts | Goes to devices? |
| --- | --- | --- | --- |
| `ca.pem`, `ca-key.pem` | a small local authority | 10 years | `ca.pem` yes, once per device. `ca-key.pem` never leaves the server. |
| `cert.pem`, `key.pem` | the server certificate, signed by the authority | 1 year | no |

A new authority may only vouch for localhost, `.local`, private address ranges and this computer's own addresses at the time it was made, so a copy of `ca-key.pem` cannot be used against other websites. (An authority made before this was added has no such limit; to get it, remove the four files in `certs/`, run `pnpm gen:certs`, and install the new `ca.pem` on each device.) A computer that later gets a public address needs a new authority too.

Devices trust the authority, not the server certificate. So renewing the server certificate, or the
computer getting a new address, **needs nothing done on any device**.

- The app's QR code and `/lanchat.crt` hand a new device the authority's certificate.
- `bash scripts/gen-certs.sh --if-needed` makes a new server certificate only when the current one ends
  within 30 days, does not name one of this computer's addresses, or is not signed by the authority.
  Otherwise it says so and changes nothing. The service runs it every time it starts. A certificate LAN
  Chat did not make is never replaced (see below).
- `EXTRA_SAN="DNS:chat.lan,IP:10.0.0.5" bash scripts/gen-certs.sh` also names other hosts or addresses.
- The running server uses a renewed certificate without a restart: it checks the files every 10
  minutes, and `kill -HUP <pid>` does it at once. People already connected are not cut off.

**A certificate of your own.** If your devices already trust a certificate (from a company authority, or a
public one for a name that points at this computer), put it in `certs/` as `cert.pem` (with any
intermediate certificates after it) and `key.pem`, and take `ca.pem` out. Devices then need nothing
installed. `gen-certs.sh` leaves a certificate it did not make as it is, when the service starts and when
you run it, so renewing it is your job; the running server picks the new files up by itself. To go back to
LAN Chat's certificates, move your two files away and run `pnpm gen:certs`. (0.10.1 and earlier **replaced**
such a certificate: keep a copy elsewhere if you run one of those.) The server's warnings about days left
and missing addresses still appear; where they suggest `gen:certs`, renew at your authority instead.

**What tells you it is time:** the server logs a warning at start and daily; `/health` has a
`certificate` entry (`daysLeft`, `missingAddresses`); and the admin's room screen shows a notice in the
last 14 days, once the certificate has ended, or when it misses an address the computer now has.
Nothing is shown while all is well.

**Moving from the old setup (one self-signed certificate, 30 days).** The first `pnpm gen:certs` on an
existing server makes a new authority, so each device installs `ca.pem` once more (the app's New device? QR,
or `/lanchat.crt`). That is the last time. Until you run it, the old certificate keeps working until it ends.

## 2. Running as a service

```sh
bash scripts/service.sh install     # macOS (launchd) or Linux (systemd --user); no sudo
bash scripts/service.sh status
bash scripts/service.sh logs
bash scripts/service.sh uninstall   # data and certificates are left alone
```

It starts at login and comes back by itself within about 5 seconds if the server stops or is killed.
`PORT`, `DATA_DIR`, `CERT_DIR`, `LINK_PREVIEWS`, `ROOM_DISCOVERY`, `AI_ORIGINS` and `MAX_SOCKETS_PER_IP` set when
you run `install` are kept in the service; run `install` again to change them. `SERVICE_NAME=other` runs a
second copy beside the first.

- **macOS** writes `~/Library/LaunchAgents/com.lanchat.server.plist`; the log is `~/Library/Logs/lanchat/server.log`.
  A LaunchAgent runs while you are logged in. To run with nobody logged in, make it a LaunchDaemon instead
  (copy the plist to `/Library/LaunchDaemons`, add a `UserName` key, `sudo launchctl bootstrap system <plist>`).
- **Linux** writes `~/.config/systemd/user/lanchat.service`; logs are `journalctl --user -u lanchat`. To start at boot
  with nobody logged in: `sudo loginctl enable-linger $USER`.
- Updating: unpack the new bundle, stop the service (`uninstall`), copy `data/` and `certs/` across (or set
  `DATA_DIR` and `CERT_DIR` to a place outside the bundle), then `install` from the new bundle.

The server's data never depends on the service staying up: people already connected keep chatting through
a server restart, and the app reconnects by itself.

## 3. Backups

What the server keeps is small: `data/admin.json` (the admin passcode as a hash, rooms, branding, file limit)
and `certs/`. Messages and files are never on the server.

```sh
node scripts/backup.mjs create [--out DIR] [--keep N]   # lanchat-backup-<time>.tar.gz, readable only by you
node scripts/backup.mjs verify  <archive>               # whole? checksums, settings, certificate and key match
node scripts/backup.mjs restore <archive> [--force]     # server must be stopped
pnpm backup:verify                                      # makes, damages, verifies and restores test data
```

- **The archive contains the authority's private key.** Keep it as private as the server. It is created
  readable only by its owner; copy it to somewhere only you can reach.
- `create` copies each file whole (the settings file is always replaced in one step, so the copy is never
  half written), so it is safe to run while the server is up. `--keep 14` deletes all but the newest 14.
- `restore` refuses while the server runs (the server would write its own settings over the restored ones),
  and refuses to replace different files without `--force`, which keeps the old ones beside them as
  `*.before-restore-<time>`.
- Daily, for example: `0 3 * * * cd /path/to/lanchat && node scripts/backup.mjs create --out ~/lanchat-backups --keep 14`.
- Restoring is what makes a lost computer a small problem: install the bundle on another computer, restore,
  start. Devices that trusted the authority need nothing, as long as the new computer's address is named
  (run `bash scripts/gen-certs.sh --if-needed` there).

## What was and was not tested

Tested (details in `docs/ROADMAP_PRODUCTION.md`, Phase B):

- Certificate: new authority and renewal with the authority kept; renewal after an extra address; an ending
  certificate renewed by `--if-needed`; a running server switching to the renewed certificate by file change and by
  SIGHUP while a connection stays open; warnings in the log, `/health` and the admin screen.
- Service on macOS: install, `kill -9` (back in about 5 seconds, new process), three kills in a row, an ending
  certificate renewed by the restart, uninstall. Repeatable with `bash scripts/service-rehearsal.sh <bundle>`.
  The same rehearsal runs in CI on Ubuntu with real systemd (the `service` job).
- Browsers through a crash: `pnpm e2e` includes a check that kills the server hard three times while people chat.
- Backup: a real server with a passcode, a room, a name and a file limit; backed up, destroyed, restored; it
  started again with the same authority, room, name, limit, and the same admin passcode. A damaged archive, a
  foreign archive, a restore while running, and a restore over different files are each refused.

Not tested: a Mac or Linux machine **rebooting** (a stop and start of the service was; a power cycle was not);
LaunchDaemon mode; a real Linux computer (only CI's runner); a phone or second computer using a renewed
certificate; the app running on a certificate of your own from a company or public authority (only that the
script leaves it alone); backups run on a schedule for days.
