# Decision 0001 — Phase 0 tooling selection

Date: 2026-12-03 · Status: accepted · Scope: Phase 0 (repo baseline)

## Choices

- **Package manager: pnpm** (v12.21 detected installed; node v26.7.0).
  Lockfile pinned via `packageManager`. Rationale: strict node_modules layout
  prevents accidental cross-package imports when the repo splits into
  `server` + `app` workspaces in Phase 1.
- **Test tooling: Vitest** for server/protocol logic (selected before
  manifests, per plan §0.1). Playwright is reserved for browser-level E2E
  from Phase 2 (needs real UI to drive); installing its browser bundle now
  would buy nothing for the spike.
- **Storage wrapper: idb** (chosen from the two supplied options). Rationale:
  thin explicit-transaction API fits the plan's write-then-ack delivery
  semantics; Dexie's reactivity/schema layer is unneeded at pilot scale.
  Final IndexedDB schema lands in Phase 2 — this only fixes the wrapper.
- **Server runtime: TypeScript (strict) on Node 26 with `ws`.** HTTPS + WSS on
  a single port serving `spike/www` statically.
- **Spike client: vanilla ES modules, zero build.** Phase 0 spike is
  disposable (plan §0.2); bundling would be scope without value. The Svelte 5
  app workspace arrives in Phase 1.

## Deferred until Phase 1 (recorded, not decided)

- Workspaces layout (`server` + `app`), Tailwind config, Svelte 5 scaffold,
  CI provider, lint/format tooling.

## Reversibility

All choices live in manifests/docs; none are load-bearing for later phases
except the storage wrapper (recorded rationale makes re-evaluation cheap).
