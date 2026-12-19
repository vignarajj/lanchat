## What changes, and why

## How it was checked

- [ ] `pnpm test`, `pnpm typecheck` and `pnpm --filter @lanchat/app check` pass
- [ ] `pnpm e2e` passes (if the app or server behaviour changed)
- [ ] A test covers the change, and the docs or `RELEASE_NOTES.md` ("Not yet released") say what people will notice

## Lines the project holds

- [ ] No new runtime dependency, no protocol or stored-data change, no weaker content security policy (or an issue agreed it)
