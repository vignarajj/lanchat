# Pilot checklist

Use with `docs/OPERATOR_RUNBOOK.md`. Do not start until
`docs/RELEASE_READINESS.md` is authorized.

## Before the session

- [ ] Supported browser/OS recorded for every device (Chrome first).
- [ ] `certs/cert.pem` trusted on every device; no browser warning.
- [ ] Host firewall allows the chosen HTTPS port (default 8443).
- [ ] Same scheme/hostname/port used for every device and every session.
- [ ] WAN disconnected or explicitly documented as an accepted exception.
- [ ] `curl -sk https://<host>:8443/health` returns `ok:true` and the expected
      version/protocol.
- [ ] `pnpm verify:bundle` (or the equivalent manual checks) passes.
- [ ] Every participant exports any history they need to keep.
- [ ] Group hosts understand: leaving/reloading ends their group.
- [ ] Participants understand statuses expire locally after 24 hours and
      saved copies cannot be revoked.

## During the session

- [ ] Room codes are shared only with intended participants.
- [ ] Each group has 3–5 members including its host; host stays foregrounded.
- [ ] File offers are ≤25 MiB; recipients explicitly accept/decline.
- [ ] Status photos are JPEG/PNG; no expectation of offline delivery.
- [ ] Storage warnings are treated as stop conditions for important data:
      export before continuing.
- [ ] Host loss, server restart, WiFi loss and sleep/resume are recorded with
      timestamps and the visible UI state.

## After the session

- [ ] Export required chats; verify the JSON opens.
- [ ] Record defects with browser/OS versions and reproduction steps.
- [ ] Clear test data from shared/demo profiles if appropriate.
- [ ] Confirm no unexpected runtime network destinations.
- [ ] Decide: continue pilot, fix forward, or roll back to the previous
      compatible bundle.

## Rollback trigger

Roll back for data loss, false delivery states, cross-room leakage, or a
schema the current bundle cannot read. Restore the previous app+server
bundle together, keep the same origin, and rejoin rooms. See
`docs/OPERATOR_RUNBOOK.md` §5.