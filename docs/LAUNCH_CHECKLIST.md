# LAN Chat launch checklist

**Decision — hold the public launch until the candidate passes.** Scope the first release to small groups on a trusted LAN. A participant can claim another member’s name. Do not promise verified identities, tamper-proof messages, guaranteed deletion or a tested 100-person room. See [known limits](../SECURITY.md).

Use one candidate commit throughout. Save the commit, bundle checksum, test date, device and browser versions, result, and a redacted failure note for each row. Never put room codes, keys, private messages or raw diagnostics in the public repository. A skipped check stays open. After a fix, repeat the failed scenario and all gates affected by that fix.

## 1. Automated checks on the draft PR

The verify job builds one server archive. Upgrade, rollback, Linux service and recovery checks use that same archive. Compare the **Candidate SHA-256** lines across the three jobs. Use the inner tarball checksum for the pilot, not the digest of the GitHub artifact ZIP. CI can use a temporary merge commit, so record both the PR head and the build identifier in `BUILD.json`.

| Gate | Required evidence |
| --- | --- |
| Build and packaging | Green verify job including unit and UI tests, type checks, production build, backup self-test, network and license reports, distribution archive and clean npm install with HTTPS smoke checks. Check the reports for unexpected changes. |
| Browser flows | Green e2e and workspace jobs with the complete Chrome suite. Inspect the desktop, settings and phone screenshots in the workspace artifact. Check join, admin, direct and group chat, attachments, storage, reconnect, interactions and mobile layouts. Preview consent uses a stub website response. |
| Upgrade and rollback | On the same origin, go from v0.13.0 to the candidate and back. Three browser profiles retain their messages and can chat after rollback. Explicitly keep LINK_PREVIEWS=off on the old version. |
| Host recovery | Green Linux service rehearsal, including automatic recovery after a forced stop. A physical reboot is a separate check. |
| Chat recovery | Green recovery job on the packaged server. Pull requests exercise ten browser clients for five minutes with three restarts. Run CI manually for the full 32 minutes or add `- [x] Run extended launch checks` to the PR description before pushing the candidate. The checked option also adds the README screenshots to the workspace artifact. Editing the description alone does not start a run. |

To repeat on an isolated checkout, use Node 26 and the pinned pnpm version. Never build over a running installation.

```sh
pnpm install --frozen-lockfile
pnpm gen:certs
pnpm check
pnpm backup:verify
pnpm --filter @lanchat/app build
pnpm e2e
node e2e/workspace.mjs
pnpm network:audit
pnpm licenses:report
pnpm package
pnpm package:npm
pnpm npm:rehearse
# Use a separate built v0.13.0 checkout with its dependencies installed.
bash scripts/unpack-candidate.sh
E2E_OLD_ROOT=/path/to/previous E2E_CANDIDATE_ROOT=release/candidate node e2e/release-roundtrip.mjs
```

## 2. Pilot the exact bundle on an isolated Wi-Fi network

- [ ] Follow the [30-minute pilot](PILOT_SCRIPT.md) on a host, second computer and real Android phone. Include iPhone Safari for an iOS launch. Verify the local certificate with the host first. Scan a room QR code, check a wrong code and passcode, then send a message and a phone photo. Verify the 500 MB computer transfer byte for byte. Check backgrounding, Wi-Fi loss, reconnect, member removal and return. Require no missing or duplicate messages.
- [ ] Check 320, 360, 375 and 390 px layouts plus landscape with the keyboard up, light and dark themes, 200% text zoom, keyboard-only navigation and a screen reader. Confirm that Join and Send remain reachable and every More action has a clear name. Test Safari, Firefox and tablet layouts before claiming support.
- [ ] Try 101 offline direct messages. The first 100 should arrive once on reconnect. The last draft must remain editable. Simulate a storage refusal and verify the editor retains its contents. Repeat with a group poll. A failed send must keep the choices editable and a double click must create only one poll. Export and import a chat including pins, polls, reactions and game moves. Export notes separately and confirm that downloaded file bytes have been saved separately.
- [ ] With previews off, observe no preview POST. With previews on, use a harmless public test URL. Expect one request only after pressing Get link preview. Check restored drafts, removed links, an unreachable website and a timer chat. No link fragment should be in the request.
- [ ] Send timed text, code and a file. Turn the timer off. Confirm no reaction, reply or Save to notes on the timed text or code. After five minutes, reopen both devices and inspect exports. No timed body or reaction excerpt should remain. Manual copies, existing notes, downloads and old backups can survive.
- [ ] In an isolated checkout, point SOAK_ROOT to the unpacked candidate and run `SOAK_MINUTES=32 SOAK_LABEL=candidate node e2e/soak.mjs` with that environment variable exported. Require all ten clients to recover, all three restarts, complete message counts and stable memory. Reboot the actual test host and verify rooms, service startup and automatic reconnect separately.

## 3. Release decision and recovery

- [ ] Resolve every data loss, privacy, installation and broken core flow issue. Record any lesser limitations. Review [operator settings](OPERATOR_RUNBOOK.md), the screenshots and the quick start against a clean install. Use synthetic demo data. If any required gate is red or unknown, keep the draft open and move the launch before its scheduled time.
- [ ] After approval, choose a new version, rebuild and retest the exact release artifacts. Match the GitHub and npm versions, verify a fresh installation and check the public instructions before directing visitors there. The draft PR publishes nothing.
- [ ] Keep the previous bundle and protected host backup. If messages disappear, devices cannot join or previews leak, pause promotion, disable previews, stop the candidate and restore the known-good bundle on the same origin. Preserve browser storage and host data. Verify the room, history and test transfer before resuming. A server backup cannot restore client-only history.
