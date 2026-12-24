# Browser checks

These drive the real app in headless Chrome against a real server, with several people at once (one isolated
browser context each, so each has its own storage and identity). They cover what unit tests cannot: people
joining a room, direct chat, groups, files, the server stopping and returning, the admin screens.

```bash
pnpm gen:certs                       # once
pnpm --filter @lanchat/app build     # the server serves app/dist, so rebuild after every app change
pnpm e2e                             # all checks, one after another (about 5 minutes)
pnpm e2e group restart               # only files whose name contains one of these words
E2E_VERBOSE=1 pnpm e2e group         # print each check's output, not only failures
```

CI runs `pnpm e2e` on pull requests and pushes to `main` and `release/**`. When a check fails there, the pictures taken at the moment
of failure are in the run's `e2e-output-…` artifact.

`pnpm pilot:android` is not one of these checks: it needs a real Android phone on USB and runs the steps of
[the pilot script](../docs/PILOT_SCRIPT.md) with it. CI never runs it.

## Reliability and screenshots

Run `pnpm test:reliability` for the in-memory simulations and delivery report tests. The [launch checklist](../docs/LAUNCH_CHECKLIST.md#reliability-tests) describes the 5, 32 and 180 minute browser runs and the separate 500 MB transfer. Browser tests need a working local HTTPS listener.

After building the app, run `node e2e/workspace.mjs` and `node e2e/readme-shots.mjs`. Review the captures before updating [the gallery](../docs/screenshots/). Use synthetic accounts and an example address. The phone views simulate screen sizes.

| Capture under `e2e-output/` | Destination under `docs/screenshots/` |
| --- | --- |
| `workspace/desktop.png` | `workspace.png` |
| `workspace/settings.png` | `appearance.png` |
| `workspace/phone.png` | `phone-compact.png` |
| `readme-shots/*.png` | Same filenames |

## How it works

- `run.mjs` starts each file in `tests/` as its own process and prints PASS or FAIL for it.
- `lib.mjs` gives a test what it needs: a server on a free port with a throwaway data folder, one Chrome on its
  own debugging port and profile, and `open(nick)` for a person. Nothing is shared between runs, so two runs
  can go at once and cannot disturb each other.
- A check fails if it says so, if a step times out, if the page throws an error, or if the test makes no checks.
- Pictures go to `e2e-output/<test>/` (git-ignored); on failure each person's screen is saved there.

Environment: `CHROME` picks a browser (Chrome, Chromium or Edge); `E2E_OUT` moves the picture folder;
`E2E_TIMEOUT_MS` sets how long one test may run (default 300000).

## Writing one

```js
import { run, check, roomWith, directChat } from "../lib.mjs";

await run("my-check", async () => {
  const [ana, ben] = await roomWith("ABC234", ["Ana", "Ben"]);   // the first is the admin
  await directChat(ana, "Ben");
  await ana.say("hello");
  check("Ben gets it", await ben.gets("hello"));
});
```

Habits that keep these steady:

- Wait for a thing with `gets(text)` or `until(expression)`; never sleep and hope.
- Do not name a group after a menu item (`Files`, `Groups`): the helper that opens a group would click the menu.
- The header shows "typing…" in place of the people count while someone types; wait for the count.
- Files are made by the test (`fixture`, `png`); nothing binary lives in the repository.
