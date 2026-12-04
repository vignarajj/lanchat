// Production entrypoint: one HTTPS origin serves the built Svelte app and
// the WSS signaling endpoint. No cloud, no CDN, no external runtime calls.

import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RoomStore } from "./src/rooms.ts";
import { PROTOCOL_VERSION } from "./src/protocol.ts";
import { serveStatic, startServer } from "./src/index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root =
  process.env.LANCHAT_ROOT ??
  (path.basename(here) === "server" ? path.join(here, "..") : here);

const port = Number(process.env.PORT ?? 8443);
const certDir = process.env.CERT_DIR ?? path.join(root, "certs");
const staticDir = process.env.STATIC_DIR ?? path.join(root, "app", "dist");
const version = process.env.LANCHAT_VERSION ?? "0.4.0";

const key = readFileSync(path.join(certDir, "key.pem"));
const cert = readFileSync(path.join(certDir, "cert.pem"));

const store = new RoomStore();
const staticHandler = serveStatic(staticDir);
const startedAt = Date.now();

const running = await startServer(store, {
  key,
  cert,
  port,
  staticHandler: (req, res) => {
    const url = (req.url ?? "/").split("?")[0];
    if (url === "/health") {
      res.writeHead(200, {
        "content-type": "application/json",
        "cache-control": "no-store",
      });
      res.end(
        JSON.stringify({
          ok: true,
          version,
          protocol: PROTOCOL_VERSION,
          rooms: store.size(),
          uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        }),
      );
      return;
    }
    staticHandler(req, res);
  },
});

const lanAddresses = Object.values(networkInterfaces())
  .flat()
  .filter((iface) => iface && iface.family === "IPv4" && !iface.internal)
  .map((iface) => iface?.address);

console.log(`[lanchat] v${version} protocol v${PROTOCOL_VERSION}`);
console.log(`[lanchat] app + signaling on https://localhost:${running.port}`);
for (const address of lanAddresses) {
  console.log(`[lanchat] on the LAN: https://${address}:${running.port}`);
}

const shutdown = async () => {
  await running.stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);