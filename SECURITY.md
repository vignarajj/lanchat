# Security

## Reporting a problem

Please report a security problem **privately**, not in a public issue:

- On GitHub, open the **Security** tab of this repository and choose **Report a vulnerability**.

Say what you found, which version (`/health` on the server shows it), and the steps to see it. A short note is
enough; do not wait to write a full report. This is a small project run by one person, so expect a first answer within
about a week. A fix for something that lets someone read or alter other people's messages or files, or take over
the admin, comes before everything else and goes out as a new version.

## What is in scope

The server (`server/`), the app (`app/`), the install and service scripts (`scripts/`) and the way certificates are
made and handed to devices. In particular: reaching the admin without the passcode, joining a room that is locked or
has a passcode, reading or changing someone else's chat or files, getting the server to run something or fetch
something it should not, and weakening the content security policy.

## What is known and accepted

LAN Chat is built for a network whose people you trust. These are known, are written down in
[docs/RELEASE_READINESS.md](docs/RELEASE_READINESS.md) (see "Accepted risks"), and are not security reports:

- A member of a room can write a message in another member's name, or say another member left. Preventing it needs
  per-person keys and a new protocol version.
- A member can send as fast as the connection allows. The remedy is the admin's Remove.
- Anyone on the network who can reach the server can see that it exists and open the join page.
- Running it on the open internet is not supported.

## What has been checked

A review of every message handler, the file and piece code, the server and the scripts is in
[docs/SECURITY_REVIEW_0.10.md](docs/SECURITY_REVIEW_0.10.md) (seven findings, all fixed with tests). Dependencies are
audited monthly by a workflow. What has not been done: an outside review, and a penetration test.

## Supported versions

Only the latest release gets fixes.
