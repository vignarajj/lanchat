# LAN Chat

Self-hosted browser chat for a trusted LAN pilot: 1-to-1 DMs, small groups
hosted by their creator, consent-based file transfer, local-only history, and
24-hour expiring photo statuses. No cloud at runtime; the signaling server
never touches payloads.

Currently at **Phase 0** (LAN feasibility spike, per
`lan_chat_package/LAN_Chat_MVP_Plan_Final.docx`). The spike is disposable;
nothing here pretends to be the product.

## Layout

```
server/   TypeScript + ws: HTTPS/WSS signaling (rooms, roster, heartbeat,
          SDP/ICE routing only) + static serving of spike/www
spike/    Disposable Phase 0 test page: two- and five-device WebRTC
          DataChannel probe with JSON evidence export
docs/     PHASE_0_RUNBOOK.md (device gates), PLAN_STATUS.md, decisions/
scripts/  gen-certs.sh — self-signed cert, SAN = localhost + LAN IPs
```

## Quickstart

```sh
pnpm install
pnpm gen:certs   # certs/ (gitignored), 30-day self-signed, SAN covers LAN IPs
pnpm dev         # https://localhost:8443 + LAN URL printed
pnpm test        # Vitest: room + signaling contracts
pnpm typecheck   # tsc --noEmit
```

Then follow `docs/PHASE_0_RUNBOOK.md` for the device gates. Devices must
trust `certs/cert.pem` (per-OS steps in the runbook); a click-through TLS
warning does not satisfy the Phase 0 gate.

## Ground rules (from the plan)

- Server = connection setup only. Chat/file/status payloads travel browser
  to browser over WebRTC DataChannels, host-candidate ICE, no STUN/TURN.
- Rooms = signaling boundary (6-char code, in-memory, lost on restart).
- Bounds: text ≤8 KiB; files ≤25 MiB in 16 KiB chunks with bounded
  bufferedAmount backpressure; offers expire after 60 s; delivery = receiver
  ack after durable local write.
- Group of ≤5 is hosted by its creator (Approach A): creator leaves → that
  group is unavailable. By design, not an accident.
