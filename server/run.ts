// Development entrypoint: `pnpm dev` runs signaling on WSS/8443 for the app dev server (`pnpm app`, :5174).
// The small Phase 0 test page in spike/www is also served at the root.
// Requires certs/ (pnpm gen:certs). Rooms live in memory only.

import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RoomStore } from "./src/rooms.ts";
import { startServer } from "./src/index.ts";
import { AdminAuth } from "./src/admin.ts";
import { writePidFile } from "./src/admin-cli.ts";
import { AdminStore } from "./src/admin-store.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, "..");

const key = readFileSync(path.join(repoRoot, "certs", "key.pem"));
const cert = readFileSync(path.join(repoRoot, "certs", "cert.pem"));

// Dev mode serves the app from vite :5174 while signaling stays on :8443,
// so the app origin is cross-port until Phase 6 serves the built app from
// this server. Allow those exact origins; production goes same-origin.
const devOrigins = (["localhost", ...Object.keys(networkInterfaces())
  .map((k) => networkInterfaces()[k] ?? [])
  .flat()
  .filter((iface) => iface && iface.family === "IPv4" && !iface.internal)
  .map((iface) => iface?.address)]
).map((host) => `https://${host}:5174`);

const dataDir = process.env.DATA_DIR ?? path.join(repoRoot, "data");
const adminStore = AdminStore.open(dataDir);
const auth = new AdminAuth(adminStore);
const store = new RoomStore();
store.manage({
  rooms: adminStore.data.rooms ?? [],
  people: adminStore.data.people ?? [],
  savePeople: (people) => {
    adminStore.data.people = people;
    adminStore.save();
  },
  isAdmin: (token) => auth.verify(token),
  save: (rooms) => {
    adminStore.data.rooms = rooms;
    adminStore.save();
  },
});
const running = await startServer(store, {
  key,
  cert,
  port: 8443,
  allowedOrigins: devOrigins,
  admin: { auth, log: (line) => console.log(`[lanchat] ${line}`) },
});
const removePidFile = writePidFile(dataDir);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    removePidFile();
    process.exit(0);
  });
}

const lanAddresses = Object.values(networkInterfaces())
  .flat()
  .filter((iface) => iface && iface.family === "IPv4" && !iface.internal)
  .map((iface) => iface?.address);

console.log(`[lanchat] signaling (and a small test page) on https://localhost:${running.port}`);
for (const address of lanAddresses ?? []) {
  console.log(`[lanchat] on the LAN:  https://${address}:${running.port}`);
}
