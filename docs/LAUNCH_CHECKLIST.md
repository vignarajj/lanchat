# LAN Chat launch checklist

**Decision — hold the public launch until the candidate passes.** Scope the first release to small groups on a trusted LAN. Device verification requires comparing codes independently. Avoid claims of verified legal identities, guaranteed deletion, protection of an app that is open and unlocked, or tested capacity for 100 physical devices. See [known limits](../SECURITY.md).

Use one candidate commit throughout. Save the commit, bundle checksum, test date, device and browser versions, result, and a redacted failure note for each row. Never put room codes, keys, private messages or raw diagnostics in the public repository. A skipped check stays open. After a fix, repeat the failed scenario and all gates affected by that fix.

## 1. Automated checks on the candidate

[Recorded CI results](RELEASE_READINESS.md#current-source-build) apply to the identified build. Confirm the checks again when selecting a new release archive.

The verify job builds one server archive. Upgrade, rollback, Linux service and recovery checks use that same archive. Compare the **Candidate SHA-256** lines across the three jobs. Use the inner tarball checksum for the pilot, not the digest of the GitHub artifact ZIP. CI can use a temporary merge commit, so record both the PR head and the build identifier in `BUILD.json`.

| Gate | Required evidence |
| --- | --- |
| Build and packaging | Green verify job including unit and UI tests, type checks, production build, backup self-test, network and license reports, distribution archive and clean npm install with HTTPS smoke checks. Check the reports for unexpected changes. |
| Browser flows | Green e2e and workspace jobs with the complete Chrome suite. Inspect the desktop, settings and phone screenshots in the workspace artifact. Check join, admin, direct and group chat, attachments, storage, reconnect, interactions and mobile layouts. Preview consent uses a stub website response. |
| Upgrade and server-only rollback | Upgrade three profiles from v0.13.0 and verify chat history. Keep the v8 client bundle when reverting the signaling server, with `LINK_PREVIEWS=off`. Never downgrade the browser database. |
| Host recovery | Green Linux service rehearsal, including automatic recovery after a forced stop. A physical reboot is a separate check. |
| Chat recovery | Check the [recovery report](#reliability-tests) for the same archive. Review the heap and link counts. Extended runs also check a 500 MB download. |

### Reliability tests

Run `pnpm test:reliability` after installing dependencies. It needs no ports, browsers or devices. The tests exercise ten full queues with reloads and an overflow rejection each time, groups of 20, 50 and 100 simulated members catching up after an outage, and an 8 MiB file interrupted after 100 chunks and retried from zero. They also cover lost acknowledgements, storage failures, history, expiry and the report checker. The verify job includes these tests in the full suite.

| CI trigger | Recovery duration | Desktop file transfer |
| --- | --- | --- |
| Ordinary PR or push to main | 5 minutes | Unit tests only for large files |
| PR with `- [x] Run extended launch checks` in the description before a push, or a manual run with default options | 32 minutes | 500 MB |
| Push to `release/**` or manual run with the three-hour option enabled | 180 minutes | 500 MB |

Changing the PR description alone does not trigger CI. The manual option is available once the updated workflow is on the default branch. Long runs spread approximately 384 messages over more time to keep history sizes comparable. The 500 MB test uses two isolated Chrome profiles and compares the saved file to the generated source by SHA-256. It runs on one host. The browser wake test separately interrupts signaling three times and requires one confirmed rejoin within 15 seconds each time while the direct channel remains available.

Inspect `soak-ci.json` in the recovery artifact and the separate transfer step in the Actions log. Ten Chrome clients in two groups must recover from three server stops and eight reloads. Each member must have every expected message exactly once, with identical text and IDs. Each client must end with nine connected links. The late median heap must stay within twice the early median. Review per-minute heap, process memory, DOM and listener counts for growth even on a pass. A missing report or skipped transfer leaves that result unverified. These simulations cannot measure physical Wi-Fi range, actual phone suspension, battery use or 100-device capacity.

To repeat on an isolated checkout, use Node 26 and the pinned pnpm version. Never build over a running installation.

```sh
pnpm install --frozen-lockfile
pnpm gen:certs
pnpm check
node --test e2e/soak-checks.test.mjs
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
SOAK_ROOT=release/candidate SOAK_MINUTES=180 SOAK_LABEL=endurance node e2e/soak.mjs
SOAK_ROOT=release/candidate node e2e/large-transfer.mjs
```

## 2. Pilot the exact bundle on an isolated Wi-Fi network

- [ ] Follow the [30-minute pilot](PILOT_SCRIPT.md) on a host, second computer and real Android phone. Include iPhone Safari for an iOS launch. Verify the local certificate with the host first. Scan a room QR code, check a wrong code and passcode, then send a message and a phone photo. Verify the 500 MB computer transfer byte for byte. Check backgrounding, Wi-Fi loss, reconnect, member removal and return. Require no missing or duplicate messages.
- [ ] Check 320, 360, 375 and 390 px layouts plus landscape with the keyboard up, light and dark themes, 200% text zoom, keyboard-only navigation and a screen reader. Confirm that Join and Send remain reachable and every More action has a clear name. Test Safari, Firefox and tablet layouts before claiming support.
- [ ] Try 101 offline direct messages. The first 100 should arrive once on reconnect. The last draft must remain editable. Simulate a storage refusal and verify the editor retains its contents. Repeat with a group poll. A failed send must keep the choices editable and a double click must create only one poll. Export and import a chat including pins, polls, reactions and game moves. Export notes separately and confirm that downloaded file bytes have been saved separately.
- [ ] Turn on the app lock on a computer and a phone. Check that Lock now, the time without use and a closed page all ask for the passphrase, that a wrong one stays out, and that messages sent meanwhile arrive after unlocking. Export with a passphrase and import the file on another device.
- [ ] Have someone outside the project review the build using the [reviewer brief](SECURITY_REVIEW_BRIEF.md). Fix or record every finding before a public launch.
- [ ] For a trusted hostname, run `pnpm check:hostname` on the host, then open the address on a phone that has never installed the local certificate. There should be no warning.
- [ ] With previews off, observe no preview POST. With previews on, use a harmless public test URL. Expect one request only after pressing Get link preview. Check restored drafts, removed links, an unreachable website and a timer chat. No link fragment should be in the request.
- [ ] Send timed text, code and a file. Turn the timer off. Confirm no reaction, reply or Save to notes on the timed text or code. After five minutes, reopen both devices and inspect exports. No timed body or reaction excerpt should remain. Manual copies, existing notes, downloads and old backups can survive.
- [ ] In an isolated checkout, point SOAK_ROOT to the unpacked candidate and run `SOAK_MINUTES=32 SOAK_LABEL=candidate node e2e/soak.mjs` with that environment variable exported. Require all ten clients to recover, all three restarts, complete message counts and stable memory. Reboot the actual test host and verify rooms, service startup and automatic reconnect separately.

## 3. Release decision and recovery

- [ ] Resolve every data loss, privacy, installation and broken core flow issue. Record any lesser limitations. Review [operator settings](OPERATOR_RUNBOOK.md), the screenshots and the quick start against a clean install. Use synthetic demo data. If any required gate is red or unknown, hold publication until the relevant checks pass.
- [ ] After approval, choose a new version, rebuild and retest the exact release artifacts. Match the GitHub and npm versions, verify a fresh installation and check the public instructions before directing visitors there. Merging source does not publish an npm package or a GitHub release.
- [ ] Keep the previous bundle and protected host backup. If messages disappear, devices cannot join or previews leak, pause promotion, disable previews, stop the candidate and use a verified compatible server rollback or a forward fix on the same origin. Keep the v8 client bundle and never downgrade the browser database. Preserve browser storage and host data. Verify the room, history and test transfer before resuming. A server backup cannot restore client-only history.
