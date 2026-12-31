# LAN Chat release readiness

## Published release 0.14.0

Date: 29 December 2026 · **Published to npm on 31 December 2026. The real-device pilot was not run: the owner chose to skip it.**

Checked on one Mac, on commit `d0d791d` and the package built from it (SHA-256 `78936fed78d49d3244bd7e0297ce04cf0cdf83127585c79effa89475b2f3815b`). That code is on `main`; CI's results are below.

| Evidence | Result |
| --- | --- |
| Unit, server and UI tests, types | 945 unit and server, 22 UI and 5 report tests passed. No type or Svelte errors. |
| Dependencies and reports | `pnpm audit` found nothing. Network audit, license report and 13 backup checks passed. |
| Browser checks | All 36 Chrome scenarios and 13 workspace checks passed. |
| Installation | Clean npm install of the package passed. The package holds `THIRD_PARTY_NOTICES.txt`. |
| Upgrade from 0.13.0 | Three browser profiles kept their direct and group history. An installed npm package and an installed Mac service upgraded in place, keeping the certificate authority, admin passcode, room and history. There is no server-only rollback from protocol 4. |
| Mac service | `lanchat service install` over a running service left it up in 6 of 6 tries. The service rehearsal passed 8 of 8. |
| Recovery run | Packaged server, ten people, 32 minutes, 3 restarts, 8 reloads: nothing missing (256 and 128 messages), all 90 link ends open, page memory 7.2 to 14.2 MiB, limit 14.4 (`results/soak-0.14.0-d0d791d.json`). |
| 500 MB file | The saved copy matched the original SHA-256, on one host. |

**31 December, new colours.** The palettes and background tints changed after the checks above; the signaling protocol, the stored data and the server did not. On the Mac: 947 unit and server tests, 22 UI tests, the reliability set, types, all 36 Chrome scenarios and 13 workspace checks passed, and a clean install of the npm package passed. The upgrade rehearsal, the Mac service checks, the recovery runs and the 500 MB file were not repeated. The screenshots in the README and the user guide were retaken.

The npm package was published from tag `v0.14.0` (`810ec84`). The registry checksum matches the built file, and `npx lanchat-wifi@0.14.0 --version` says 0.14.0. [CI on that commit](https://github.com/vignarajj/lanchat/actions/runs/52922483412) passed all five jobs.

Checked by CI on [44a7df5](https://github.com/vignarajj/lanchat/commit/44a7df5b663b725ce212676da5f4a11435a7734d), which adds only these notes and recovery reports to `d0d791d`. CI builds its own candidate from the commit; the tarball above was not the thing tested.

| Evidence | Result |
| --- | --- |
| [CI on the push to `main`](https://github.com/vignarajj/lanchat/actions/runs/52526606206), 29 December | All five jobs passed: tests, browser checks, Linux service recovery, workspace, and a 5-minute recovery run. |
| [Three-hour CI run](https://github.com/vignarajj/lanchat/actions/runs/52676416614), 30 December: recovery and 500 MB | Passed. 180 minutes, 3 restarts, 8 reloads: nothing missing (256 and 128 messages), all 90 link ends open, page memory 7.1 to 13.9 MiB, limit 14.2. The saved 500 MB copy matched. |
| The same run: browser checks | **35 of 36, so the run is marked failed.** `one-device` failed: its join step looked for the PIN fields before a slow machine had finished starting the app. The app showed the right screen. The step now waits (`e2e/lib.mjs`); all 36 passed on the Mac with the change. |

With Chrome slowed eight times on the Mac, the first Join was three times answered only after more than 10 seconds, once over 60, with no change on the button meanwhile. It did not recur in 94 further tries and the cause is not known.

Checked on the first candidate (`819ae51`) and not repeated:

| Evidence | Result |
| --- | --- |
| Three-hour recovery run | 180 minutes, 3 restarts, 8 reloads: nothing missing (256 and 128 messages), all 90 link ends open, page memory 7.2 to 14.0 MiB, limit 14.4 (`results/soak-0.14.0-3h.json`). Memory stopped rising at about minute 140, when the open chat reached the 200 messages it draws at once, and stayed between 13.7 and 14.4 MiB to the end. |
| By hand in ego lite and a second browser | Admin and room, join with PIN, device codes, direct and group messages, a 3 MB file compared byte for byte, a poll, app lock with a wrong passphrase, the PIN from another browser, server stopped and started, note from a message, encrypted export, a 360 px screen. All worked. |

By script through the real screens, with the fixes below in place: the 101st offline message is refused and stays editable; a refused save keeps the message and the poll; a double click makes one poll; an encrypted export imported on a new browser brought back messages, reaction, poll vote, game board and pin, and notes export and import worked.

### Fixes since the first candidate

| Found by | Fix |
| --- | --- |
| Upgrade rehearsal | `lanchat service install` over a running Mac service left the server stopped. It now waits (`76d935f`). |
| Firefox test build | A reload stayed on "Rejoining room" until Firefox's storage question was answered (`76d935f`). |
| Screen size and text size checks | The phone header cut the workspace name; 200% text scrolled sideways (`d0d791d`). |
| Accessibility check | No focus mark on the colour field; a 16 px "Verify device" button (`d0d791d`). |
| Reading the code | An open page did not say to reload after a server update; no licence texts shipped with included libraries (`d0d791d`). |
| Firefox test build | Every certificate authority had the same name, so Firefox could not get past the warning for a second server. New ones are named apart (`d0d791d`). |

**Not tried**

- **The [pilot on real phones](PILOT_SCRIPT.md): skipped.** 0.14.0 has not run on any real phone or on a second computer.
- A real iPhone or iPad, the ordinary Firefox release, desktop Safari and a screen reader. Safari was tried only in the iOS Simulator, Firefox only as a test build. iOS offers a strong password on the PIN fields; no field setting tried stops it.
- A server computer rebooting.
- A three-hour recovery run of the tarball above on the Mac. The memory check in the recovery runs passed by 0.4 MiB or less, so it could fail narrowly on another machine.
- An [outside security review](SECURITY_REVIEW_BRIEF.md), and a trusted hostname with a real domain and public certificate.

## Encrypted storage, app lock and encrypted exports (25 December 2026)

Checked on 25 December 2026 on one Mac, on [e1f2db0](https://github.com/vignarajj/lanchat/commit/e1f2db0) and the package built from it (SHA-256 `a3247b034be7ac1fb474e0a380934354d45a10a913b6601c49b285d1e8eef687`). CI results are on [pull request 4](https://github.com/vignarajj/lanchat/pull/4). Repeat the launch checklist on the build you select.

| Evidence | Result |
| --- | --- |
| Unit, server and UI tests, types | 905 and 22 passed in CI. No type or Svelte errors. One server test failed once on a heavily loaded computer and passed three times alone. |
| Browser checks | All 32 Chrome scenarios passed, including the new app lock and trusted hostname checks. |
| Upgrade from 0.13.0 | Three profiles kept their history after the upgrade, and after a server-only rollback with the upgraded browser bundle. The app itself cannot be rolled back: 0.13.0 cannot open the upgraded storage. |
| 500 MB file | The saved copy, read back from encrypted storage, matched the original SHA-256. |
| Recovery run | Packaged server, ten people, 32 minutes, three restarts, eight reloads: nothing missing (256 and 128 messages), all 90 link ends open, page memory 7.2 to 14.2 MiB (`results/soak-data-lock.json`). Earlier runs found lost messages; see below. |
| Reload loop | Six people, one reloading at a time, 600 reloads: every link was usable after each. Before the fix a link broke within 4 reloads in one run and 129 in another. |
| Safari (before the review fixes) | iPhone **Simulator**, iOS 26.5: joined, received a message and a picture, turned the lock on, locked, unlocked, and got a message sent while locked. Not a real phone. |
| Packaging | npm rehearsal, network audit, license report and backup self-test passed on [160b118](https://github.com/vignarajj/lanchat/commit/160b118), before the fix below. |

**Lost group messages, found and fixed.** Some recovery runs ended with two people missing each other's group messages, though everyone else had them. A new link could report open while the browser was still applying the connection details that the device proof is built from. Building the proof then failed, nothing tried again, and the two stayed silent to each other until one reloaded. The app now waits for those details ([cdcf226](https://github.com/vignarajj/lanchat/commit/cdcf226)). The first failed run (`results/soak-data-lock-failed.json`) did not record which messages were lost, so it is not proven to be the same fault; its pattern matches. The published 0.13.0 does not have the device proof.

Still open: a [pilot on real phones](PILOT_SCRIPT.md), an [outside security review](SECURITY_REVIEW_BRIEF.md), and a trial of the trusted hostname with a real domain, public certificate and LAN DNS. The hostname check uses a test authority and tells Chrome where the name leads.

## Current source build

[CI on 24 December 2026](https://github.com/vignarajj/lanchat/actions/runs/51539576238) passed all five jobs for [360fa4f](https://github.com/vignarajj/lanchat/commit/360fa4fd650c9cf91d2017bc7583a322f555accb). The build still reports 0.13.0. Use the commit and checksum to distinguish it from the published package.

| Evidence | Result |
| --- | --- |
| Verification | 861 unit and server tests, 18 UI tests, five delivery report tests, 13 backup checks, type checks, build, dependency reports and installation passed. |
| Browser recovery | 29 Chrome scenarios passed, including three confirmed signaling rejoins within 15 seconds each. The direct channel stayed available during these outages. |
| Packaged server | Ten profiles, two groups, 32 minutes, three restarts, eight page reloads. Every member retained the expected 256 or 128 messages with matching text and IDs. All 90 link ends recovered. |
| Memory | Early and late median page heaps were 6.8 and 13.3 MiB. The limit was 13.6 MiB. Track longer runs before drawing conclusions about memory growth. |
| Files and service | The saved 500 MB download matched the original SHA-256 on one host. All seven Linux service checks passed. Three profiles kept their history across upgrade and rollback. |

The verify, service and recovery jobs used the same tarball with SHA-256 `4e89780adf537125c036dfba0d8fef25a93824dbc2b95c19bbf2c76280640c48`. This digest applies only to that build.

**Release decision** · Keep public release approval separate from merging source. Follow the [launch checklist](LAUNCH_CHECKLIST.md) and [physical device pilot](PILOT_SCRIPT.md) on the selected release bundle. Phone suspension, actual Wi-Fi loss, host reboot and 100 physical devices remain unverified. The service assumes trusted participants.

## Earlier release 0.13.0

The remaining evidence and limitations describe 0.13.0 and earlier versions.

Date: 2026-12-22 · Verdict: **can be released without the real-device pilot. Not proven ready for production.**

0.13.0 adds reply with a quote, emoji reactions, search in notes, and dice and coin. No change to the signaling protocol (3), the chat data (schema 6) or the
dependencies. The new features of 0.13.0 and 0.12.0 were run on one Mac only: **none of them has been tried on a
real phone.** The real-device results further down are from 0.11.0 and earlier. Earlier releases:
[RELEASE_READINESS_HISTORY.md](history/RELEASE_READINESS_HISTORY.md).

## What changes the verdict

1. Run [PILOT_SCRIPT.md](PILOT_SCRIPT.md) on real devices and send back the diagnostics files and results.
2. The diagnostics are reviewed, and anything that failed is fixed and repeated.
3. This page then says **ready for production on a trusted LAN**. A fix goes out as a new version.

"Trusted LAN" means the people on the network are people you would let into the room: see the accepted risks.

## Evidence

| Area | What was done | Result |
| --- | --- | --- |
| Unit and server tests | `pnpm test` | 842 of 842 |
| Types | `pnpm typecheck`, app `svelte-check` | No errors, no warnings |
| Browser checks (real app, real server) | `pnpm e2e`, several people per run | 26 of 26 in Chrome (headless) |
| 0.13.0 in ego lite (22 Dec 2026) | Server from the source checkout on a spare port, three people, over browser data left by 0.12.0: direct chat (reply, reaction, die, coin), a group of three (reply, reactions from two people, coin, reload), a 390 px screen in light theme, notes search, page errors | Pass. Older chats, files and games still shown. Games, polls and file transfer were not repeated by hand (browser checks cover them) |
| 0.13.0 upgrade and rollback (22 Dec 2026) | `e2e/rehearsal-upgrade.mjs` from built 0.12.0 and back, over stored browser data | Nothing lost. It does not look at reactions after a rollback |
| 0.13.0 npm package (22 Dec 2026) | `pnpm npm:rehearse`, `pnpm network:audit`, `pnpm backup:verify` | Pass (macOS only) |
| 0.13.0 from the npm registry (22 Dec 2026) | Published checksum compared with the built file; `npx lanchat-wifi@0.13.0 --version` | Same checksum; says 0.13.0 |
| 0.12.0 by hand in ego lite (22 Dec 2026) | Release bundle server on a spare port, three people: admin and room, direct and group chat, code blocks, long message, both games (win, decline, resign, rematch, watching, reload part way), a poll (change a vote, close), pin, notes (save from a message and a code block, edit, reload, search, Clear all history), a 2.9 MiB file, a 390 px screen, light theme, server stopped and started again | Pass after four fixes, each with a check: a message arriving closed the poll or game form and took the cursor; the chat list still said "Your turn" after one's own winning move or resignation; it showed an invite's text meant for old versions |
| 0.12.0 upgrade and rollback (22 Dec 2026) | `e2e/rehearsal-upgrade.mjs` from built 0.11.3 and back, over stored browser data | Nothing lost |
| 0.12.0 npm package (22 Dec 2026) | Built from a clean copy of the release branch, `pnpm npm:rehearse`; `pnpm network:audit`; `pnpm backup:verify` | Pass (macOS only) |
| Full pass by hand-written script | ego lite (two people) and headless Chrome (one): chat, groups, files, status, admin, phone sizes, server stop and return, diagnostics | Pass |
| 0.10.3 changes in ego lite (18 Dec 2026, bundle server on throwaway ports) | Main page is join-only and has the certificate help with a download that holds no key; `/admin` sets a passcode, creates a room and stays signed in after a refresh; a second name from the same computer and a repeated name are refused with their messages; three people in a room, a group made by one, the maker leaves, the other two keep chatting, and the maker gets the missed messages on return | Pass. Not repeated here: files, statuses, phone sizes, server stop and return (covered by the browser checks) |
| 0.11.0 changes by hand (19 Dec 2026) | The admin's "Where people join" list at desktop and phone width, in light and dark, with a certificate that names the address and with one that does not (warning shown), and its QR code; a release bundle unpacked into an empty folder and started as a new user would (certificates made, admin passcode, a room, two people joined from two addresses of the same computer) | Pass. Not repeated: files, statuses, groups in that pass (covered by the browser checks) |
| 0.11.3 changes by hand (21 Dec 2026) | The npm package installed with `npm install -g` into a scratch folder, started with `lanchat` (certificates and data made in its own home folder, no key inside the program folder), the nine bundle checks against it, `lanchat admin status`; the service rehearsal against the installed package (7 of 7, macOS) | Pass. Not tried: Linux by hand, `npx` from the registry, an upgrade over an older global install |
| CI on every push to `main` | tests, types, build, network audit, licences, package, browser checks, service rehearsal | Check the run for the commit to be tagged |
| Server as a service | macOS launchd; Linux systemd in CI: kill, three kills, certificate renewal at restart, and the daily check renewing an ending certificate while the same server process keeps running | Pass |
| Certificates | New authority, renewal without touching devices, live switch, warnings; a certificate of your own is left alone, with the macOS and the Homebrew `openssl` | Pass |
| Backup and restore | `pnpm backup:verify`; a real server destroyed and restored | Pass |
| Upgrade and rollback | 0.9.0 to 0.10.0 and back over stored browser data | Nothing lost |
| Install document | First run and backup from a freshly unpacked bundle | Pass (macOS only) |
| Security review | Every frame handler, pieces, files, server, scripts ([SECURITY_REVIEW_0.10.md](SECURITY_REVIEW_0.10.md)) | 7 findings fixed with tests |
| Dependencies | `pnpm audit`, monthly job | Nothing reported on 16 December |
| Size | 90 fully linked; one device linked to 99, including a Pixel 3 ([MEASUREMENTS.md](MEASUREMENTS.md)) | Pass; 100 everyone-to-everyone not reached |
| Soak | 32 minutes, ten people, three server restarts | No message lost |
| Soak on the public 0.11.3 release (21 Dec 2026) | The bundle downloaded from the GitHub release (checksum checked) and unpacked, 30 minutes, ten people, two groups, three server kills, seven reloads (`results/soak-0.11.3-public.json`) | 360 of 360 messages held by every member, 15 of 15 long messages whole, no failed send, all 90 link ends open, none left over, page memory 5.8 to 10.1 MiB. Not tried: files, real network drops, more than ten people |
| Soak on the 0.13.0 bundle (22 Dec 2026) | The bundle built from the release branch, 30 minutes, ten people, two groups, three server kills, reloads (`results/soak-0.13.0.json`) | 360 of 360 messages held by every member, long messages whole, no failed send, all 90 link ends open, none left over, page memory 6.3 to 12.1 MiB. Not tried: files, games, polls or reactions during the soak |
| Soak on the 0.12.0 bundle (22 Dec 2026) | The bundle built from the release commit, 30 minutes, ten people, two groups, three server kills, reloads (`results/soak-0.12.0.json`). Built before the last commit, which changes the chat screen and chat-list wording, not delivery | 360 of 360 messages held by every member, long messages whole, no failed send, all 90 link ends open, none left over, page memory 5.9 to 10.7 MiB. Not tried: files, games or polls during the soak |
| Pilot script rehearsed with stand-ins, 17 December (**not** the real-device pilot) | iPhone 17e Simulator (Safari) as the phone, two headless Chrome people, a throwaway server on one Mac. Joined by typed code; "close the tab" was done by clearing its session storage; diagnostics were offered for download and read with Safari's View | Steps 1 to 7, 9 and 10 pass; 500 MB saved byte for byte. Step 8 (Wi-Fi off) and QR scanning not run |
| Pilot steps with a real Android phone, 17 December (`pnpm pilot:android`), run after the release | Pixel 3 (Android 15, Chrome 159) over Wi-Fi as the phone; two headless Chrome people and a throwaway server on one Mac. Diagnostics from all three read: nothing waiting or undelivered, every file complete, the phone's page never reloaded. An earlier run failed from step 5 when the Mac's `adb` server restarted; the script now reconnects | All 10 steps pass; caught up 4 s after the phone's Wi-Fi returned. Not covered: joining by QR code; the 500 MB file went between the two people on the Mac; step 6 opened the file chooser but the page never went to the background, and the script supplied the picture |
| Pilot steps with a real iPhone, 18 December | iPhone XR (iOS 18.7, Safari) on Wi-Fi as the phone; the other two people were two browser pages (ego lite) on one Mac, and a throwaway server on port 8556. Joined by a typed code | Steps 1 to 8 pass: messages in order both ways, a 2-minute screen lock and 2 minutes on the home screen caught up within 30 s, a group, a screen recording (1.7 MiB) offered and accepted, a 500 MB file and a 200 KB file between the Mac pages byte for byte, and three group messages sent while the phone's Wi-Fi was off arrived by themselves. Seen, not fixed: the Mac page showed the phone "Connected" for over a minute after its Wi-Fi went off; a code block typed on the phone arrived as plain text (not investigated). Not done: steps 9 and 10, the phone's diagnostics file, QR join, a real photo (the picker gave a screen recording), the 30-second slow pick |

## What has not been tried

- **0.13.0 and 0.12.0 on real devices:** replies, reactions, the game boards by touch, polls and notes on a phone, the six-tab bar on a small
  phone, browsers other than Chrome, Linux by hand.
- **The whole real-device pilot.** The Android phone's steps were run by script and a real iPhone ran steps 1 to 8
  by hand (above). Not run: the iPhone's steps 9 and 10, a second computer, joining by QR code, a photo picked on
  the phone, and several real devices together on one Wi-Fi.
- Camera and QR scanning on a phone, a screen reader (VoiceOver, TalkBack), a phone locked for a long time,
  iPad, Firefox, desktop Safari by hand.
- Installing the certificate by hand on an iPhone (the simulator was given it directly).
- A server computer rebooting, a real Linux computer (only CI's), Linux firewall commands, backups on a
  schedule over days.
- 100 real people; a session longer than 32 minutes; a history over 5,000 messages; very large group files.
- AI assist with a real cloud provider.

## Accepted risks

- The source build verifies device signatures. First-contact identities still depend on independent code comparison. Older clients must reload. See [security limits](../SECURITY.md).
- A member can send as fast as the connection allows; the remedy is the admin's Remove.
- Browsers may delete stored chats when space runs low. The app asks them not to and says when they refuse.
- The server must be running for anyone to join or reload. People already connected carry on without it.

The full list of limits is in [OPERATOR_RUNBOOK.md](OPERATOR_RUNBOOK.md) §7.

## Devices and accessibility, 16 December 2026

One Mac, one real Android phone on its Wi-Fi, and simulated or headless peers. No real iPhone and no
second computer were used. Run before the diagnostics button was added.

### Android: Chrome 159 on a Pixel 3 (Android 15) with a desktop Chrome peer

| Check | Result |
| --- | --- |
| Opens with the local authority installed through Android's settings, no warning | Pass |
| Join a room by code; linked to the desktop; direct messages both ways with delivery ticks | Pass |
| A group made on the desktop appears; messages, group description and emoji search with the keyboard up | Pass |
| A group file and a direct file received | Pass |
| A picture picked on the phone and sent, direct and to a group | Failed, fixed |
| Back to the chat list: a new message counts as unread | Pass |
| Messages sent while Chrome was in the background (about 30 s and 100 s) arrive on return | Pass |
| Wi-Fi off and on: a message written on each side while off arrives | Pass |
| Reload restores the room; reconnects by itself after a server restart | Pass |
| Sideways: one pane; typing and sending | Failed with the keyboard up, fixed |
| Rooms of 30, 60 and 100 people (the phone linked to all), one group message to all | Pass (`MEASUREMENTS.md`) |
| Camera, light theme on the phone, TalkBack, a locked screen for long, other phones | Not tested |

The failed file had two causes. A retry and a wake-up together opened two server connections, and the
server then told the app that another tab had taken over. And the other side closed the direct link as
soon as the server lost the phone, which happens whenever the file picker is open.

### iPhone: Safari in the iOS Simulator (iPhone 17e, iOS 26.5) with a desktop Chrome peer

| Check | Result |
| --- | --- |
| Opens with the local authority trusted, no warning; `/lanchat.crt` served as a certificate | Pass (authority added with `simctl`, not through the Settings screens) |
| Join a room by code; linked to the desktop; direct messages both ways with delivery ticks | Pass |
| A group made on the desktop appears, and messages arrive | Pass |
| A small file received (Safari asks before saving); a 3.9 MiB photo sent from the library | Pass |
| Typing: no zoom, Send keeps the keyboard, header and dialogs stay on screen | Failed, fixed |
| Emoji search with the keyboard up | Failed, fixed (two rows of results) |
| Sideways: one pane with room to type | Failed, fixed |
| Messages after going Back to the chat list count as unread | Failed, fixed |
| Messages sent while Safari was in the background (about 75 s) arrive on return | Pass |
| Reload restores the chat; reconnects by itself after a server restart | Pass |
| Camera, Wi-Fi drop, iPad, installing the authority by hand | Not tested |

Repeated after the Android fixes: join, a message sent while Safari was in the background, and a 3.9 MiB
photo after 40 s in the picker all pass. While Safari is asleep the sender can see "Not delivered"; it
changes to delivered when Safari wakes.

Cosmetic, not fixed: a button keeps its hover highlight after a tap on iOS.

### Desktop browsers

| Check | Result |
| --- | --- |
| Microsoft Edge 159: all browser checks | Pass, 17 of 17 |
| Google Chrome 159: all browser checks | Pass, 17 of 17 |
| Full pass by hand-written script in ego lite, three people (two in ego lite, one in headless Chrome) | Pass |

### Accessibility and phone layout (375×667 and sideways, light and dark, headless Chrome)

| Check | Result |
| --- | --- |
| Every visible control has a name; images have alternative text | Pass |
| Controls at least 24×24; no sideways scrolling | Pass |
| Text contrast 4.5:1 (3:1 for large text) | Failed on times in the selected chat row (4.3), fixed. Emoji glyphs are in colour and are not judged |
| Keyboard focus is visible on the join, chat and settings screens | Pass |
| Developer tools box on a short screen | Its hint was cut off, fixed |
| Screen reader (VoiceOver, TalkBack) | Not tested |
| Admin panel at phone size, status viewer, file viewer | Not audited |


## Rollback

See `OPERATOR_RUNBOOK.md` §5. Restore matching app and server together. 0.11.3, 0.11.2, 0.11.1, 0.11.0, 0.10.3, 0.10.2 and 0.10.1 change no stored data
and no protocol, so going back to 0.10.3 or any of those needs nothing but the older bundle.

## Release decision

21 December 2026: released as `v0.11.3` on the owner's instruction, to carry the npm install (package `lanchat-wifi`) and
the new README. The app and server code are those of 0.11.0. `v0.11.1` and `v0.11.2` were tagged first but never
published to npm, because npm refused the package names `lanchat` and `lanchat-server`. Not tried: what is listed above.

19 December 2026: released as `v0.11.0` on the owner's instruction, to carry the admin's list of where people join, the
daily certificate check, the "not answering" status, and a repository ready to be made public. Not tried: the pilot's
last two steps on the iPhone, a second computer, QR scan, a real photo pick, Firefox, desktop Safari, iPad.

18 December 2026: released as `v0.10.3` on the owner's instruction, to carry one name and one device per room, the admin
at `/admin`, the join-only main page and the certificate help. Not tried: the pilot steps on a real iPhone, a second
computer, QR scan, a real photo pick, Firefox, desktop Safari, iPad. The full-app pass in ego lite was not repeated
for these changes.

18 December 2026: released as `v0.10.2` on the owner's instruction, to carry the certificate fix (the script no
longer replaces a certificate you supplied). Nothing else changed, so the decision below still stands.

17 December 2026: released as `v0.10.1` on the owner's instruction to skip the pilot and go on.

- **The real-device pilot was not run before the release.** Its Android phone steps were run afterwards by
  script. A fault that only shows on an iPhone, a second computer or several real devices together is in this
  release if there is one. What is still unchecked is listed above.
- **Settings as shipped:** the server may fetch link previews (`LINK_PREVIEWS`) and shows nearby rooms
  (`ROOM_DISCOVERY`); AI assist is off (`AI_ORIGINS` is empty).
- **CI:** the tag is made only on a commit that passed on `main`.
