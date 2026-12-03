# LAN Chat — plan status tracker

Source of truth: `lan_chat_package/LAN_Chat_MVP_Plan_Final.docx` (3 Dec 2026).
This file tracks execution status only; scope changes require a plan revision,
not an edit here.

| Phase | Work item | Ref | Status | Tests | Docs | Commit | Notes |
|---|---|---|---|---|---|---|---|
| 0 | 0.1 tooling + scope decisions recorded | 0.1 | Done | Yes | Yes (dec 0001) | pending | pnpm, Vitest, idb; Playwright deferred to P2 |
| 0 | 0.2 two-device spike harness + cert flow | 0.2 | Done (harness) | Yes (signaling) | Yes (runbook) | pending | Device execution pending operator |
| 0 | 0.2 device gate: 2-device 10/10 + 25 MiB | 0.2 | Blocked | — | — | — | Needs user's devices + WAN toggle |
| 0 | 0.3 five-peer relay gate (WAN off) | 0.3 | Blocked | — | — | — | Needs 3–5 devices |
| 0 | 0.4 environment outcomes + fleet definition | 0.4 | Blocked | — | — | — | After 0.2/0.3 evidence |
| 0 | 0.4 repo baseline: git, commands, review flow | 0.4 | Done | Yes | Yes (README) | pending | |
| 0 | Phase 0 report + re-estimate → review | §12 | Not Started | — | — | — | After gates; evidence JSON from runbook |
| 1 | Runtime, rooms, transport | P1 | Not Started | — | — | — | Gated on Phase 0 pass |
| 2 | Durable direct messaging + schema + export | P2 | Not Started | — | — | — | |
| 3 | Direct file transfer + consent + integrity | P3 | Not Started | — | — | — | |
| 4 | Groups + host relay + per-recipient delivery | P4 | Not Started | — | — | — | |
| 5 | Photo statuses (24h) | P5 | Not Started | — | — | — | |
| 6 | Qualify, package, pilot, rollback rehearsal | P6 | Not Started | — | — | — | |

## Next recommended phase

User executes `docs/PHASE_0_RUNBOOK.md` gates 1–3 → returns evidence JSON →
implementer compiles Phase 0 report + rebaselined estimates → user review
gate → Phase 1 only after approval.

## Stop conditions inherited from the plan

Host-only ICE failure, unachievable cert trust, or required-browser failure
end execution and return to planning. No TURN, no server payload relay, no
workaround without explicit approval.
