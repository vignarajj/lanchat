# Contributing to LAN Chat

Thanks for looking. LAN Chat is a small project with a narrow aim: private chat and file sharing for people on the
same network, in a browser, with no cloud and no accounts. Changes that keep it that way are welcome.

## Before you start

- **A bug or a device that does not work:** open an issue (there are templates). A report that says which phone,
  browser and step failed is worth more than a fix.
- **A small fix, a typo, a clearer sentence:** open a pull request.
- **Anything larger:** open an issue first, so nobody writes something that cannot be merged.

These are the lines the project holds, so a change that crosses one needs a discussion first:

- **The server carries no content.** It sees who joined a room and passes connection setup between browsers. Chat and
  files go browser to browser.
- **No new runtime dependency** without a reason in the issue. The dependency list is short on purpose
  ([docs/DEPENDENCIES.md](docs/DEPENDENCIES.md)).
- **No change to the signaling protocol (version 3) or the stored data (schema 6)** without an issue: both have to
  work for people upgrading.
- **The content security policy stays strict.** No inline scripts, no outside origins.
- **It is for a trusted network**, not the open internet. The accepted risks are in
  [docs/RELEASE_READINESS.md](docs/RELEASE_READINESS.md).

## Setting up

You need Node.js 26 or newer, pnpm 12.21 (`corepack enable`), `bash`, `openssl` and `curl`.

```sh
pnpm install --frozen-lockfile
pnpm gen:certs        # a local authority and a server certificate in certs/ (gitignored)
pnpm dev              # signaling server on https://localhost:8443
pnpm app              # the app on https://localhost:5174, in another terminal
```

Open `https://localhost:5174`. Your browser will warn about the certificate until you trust `certs/ca.pem`
([docs/USER_GUIDE.md](docs/USER_GUIDE.md) has the steps for each system).

## Checks before a pull request

```sh
pnpm test:reliability              # focused simulations without ports or devices
pnpm test                          # unit and server tests
pnpm test:ui                       # component tests
pnpm typecheck                     # server types
pnpm --filter @lanchat/app check   # app types (svelte-check)
pnpm --filter @lanchat/app build   # the browser checks use the built app
pnpm e2e                           # real app, real server, headless Chrome, several people
```

CI runs these checks on pull requests and pushes to `main` and `release/**`, with Linux service and [packaged recovery tests](docs/LAUNCH_CHECKLIST.md#reliability-tests). A change that alters behaviour comes with a
test, and with a line in the docs or [RELEASE_NOTES.md](RELEASE_NOTES.md) under "Not yet released" if people would
notice it.

## Style

- TypeScript and Svelte 5, formatted the way the surrounding code is.
- Commit messages in the form `type(area): what changed`, for example `fix(app): a hello lost on a new link no
  longer leaves a person unknown`. The body says why.
- Plain words in anything a person reads: error messages, docs, release notes. Say what happened and what to do.

## Reporting a security problem

Do not open a public issue. See [SECURITY.md](SECURITY.md).

## Licence

By contributing you agree that your work is released under the project's [MIT licence](LICENSE).
