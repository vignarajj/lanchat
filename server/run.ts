// Phase 0 entrypoint: `pnpm dev` → serves spike/www + signaling on WSS/8443.
// Requires certs/ (pnpm gen:certs). Rooms live in memory only.

import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RoomStore } from "./src/rooms.ts";
import { startServer } from "./src/index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, "..");

const key = readFileSync(path.join(repoRoot, "certs", "key.pem"));
const cert = readFileSync(path.join(repoRoot, "certs", "cert.pem"));

const running = await startServer(new RoomStore(), { key, cert, port: 8443 });

const lanAddresses = Object.values(networkInterfaces())
  .flat()
  .filter((iface) => iface && iface.family === "IPv4" && !iface.internal)
  .map((iface) => iface?.address);

console.log(`[lanchat] signaling + spike pages on https://localhost:${running.port}`);
for (const address of lanAddresses ?? []) {
  console.log(`[lanchat] on the LAN:  https://${address}:${running.port}`);
}
