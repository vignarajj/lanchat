# LAN Chat

Self-hosted browser chat for a trusted LAN pilot: 1-to-1 DMs, small groups
hosted by their creator, consent-based file transfer, local-only history, and
24-hour expiring photo statuses. No cloud at runtime; the signaling server
never touches payloads.

Currently at **Phase 1 complete** (app/server foundation with room-scoped
direct channels, per `lan_chat_package/LAN_Chat_MVP_Plan_Final.docx`).
Evidence: `docs/PHASE_0_REPORT.md` (feasibility) and
`docs/PHASE_1_REPORT.md` (foundation + device acceptance).

## Layout

```
server/   TypeScript + ws: HTTPS/WSS signaling (version-1 protocol, rooms,
          roster, heartbeat, origin/throttle checks, SDP/ICE routing only)
          + static serving of spike/www
app/      Svelte 5 + Vite + Tailwind 4: the product shell — join flow with
          real signaling states, roster, peer pair lifecycle (perfect
          negotiation, bounded ≤30s reconnect). Chat surfaces arrive next.
spike/    Disposable Phase 0 test page (kept for evidence reproducibility)
docs/     protocol-events.md (wire inventory), PHASE_0_REPORT.md,
          PHASE_0_RUNBOOK.md, PHASE_1_REPORT.md, PLAN_STATUS.md, decisions/
scripts/  gen-certs.sh — self-signed cert, SAN = localhost + LAN IPs
```

## Quickstart

```sh
pnpm install
pnpm gen:certs   # certs/ (gitignored), 30-day self-signed, SAN covers LAN IPs
pnpm dev         # signaling + spike: https://localhost:8443 (+ LAN URL printed)
pnpm app         # app dev server: https://localhost:5174 (same certs)
pnpm test        # Vitest: server (room/signaling) + app (client state machines)
pnpm typecheck   # tsc --noEmit (server)
pnpm --filter @lanchat/app check   # svelte-check (app)
```

Open `https://localhost:5174` on the LAN machine and on any device that has
installed the CA (`certs/cert.pem` — per-OS steps in `docs/PHASE_0_RUNBOOK.md`).
Pick the same 6-character room code on both ends; the roster and live channel
states show up immediately.

## Room lifecycle

- joining a room stakes a 6-char code; first joiner creates it in memory
- roster updates broadcast on join, leave, takeover, and sweep
- a duplicate-tab join with the same nick **takes over** that seat (old socket
  gets `session-taken`); the new tab continues cleanly
- server restart loses all rooms; the app shows the bounded reconnect window
  (≤30 s, 0.5s→5s backoff) and then an explicit manual-retry state
- host-candidate-only ICE: DataChannels establish device-to-device; the server
  is never involved in payload traffic

## Ground rules (from the plan)

- Server = connection setup only. Chat/file/status payloads travel browser
  to browser over WebRTC DataChannels, host-candidate ICE, no STUN/TURN.
- Rooms = signaling boundary (6-char code, in-memory, lost on restart).
- Bounds: text ≤8 KiB; files ≤25 MiB in 16 KiB chunks with bounded
  bufferedAmount backpressure; offers expire after 60 s; delivery = receiver
  ack after durable local write.
- Group of ≤5 is hosted by its creator (Approach A): creator leaves → that
  group is unavailable. By design, not an accident.
