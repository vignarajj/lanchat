// Production entrypoint: one HTTPS origin serves the built Svelte app and
// the WSS signaling endpoint. No cloud, no CDN. The only outbound requests
// are link previews (server/src/link-preview.ts), which LINK_PREVIEWS=off
// switches off.

import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RoomStore } from "./src/rooms.ts";
import { PROTOCOL_VERSION } from "./src/protocol.ts";
import { serveStatic, startServer } from "./src/index.ts";
import { LinkPreviewer } from "./src/link-preview.ts";
import { AiOriginsError, parseAiOrigins } from "./src/ai-origins.ts";
import { AdminAuth } from "./src/admin.ts";
import { runAdminCli, writePidFile } from "./src/admin-cli.ts";
import { AdminStore, AdminStoreError } from "./src/admin-store.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root =
  process.env.LANCHAT_ROOT ??
  (path.basename(here) === "server" ? path.join(here, "..") : here);

// Admin settings live here; keep it when moving to a new version.
const dataDir = process.env.DATA_DIR ?? path.join(root, "data");

if (process.argv[2] === "admin") {
  process.exit(await runAdminCli(process.argv.slice(3), dataDir));
}

const port = Number(process.env.PORT ?? 8443);
const certDir = process.env.CERT_DIR ?? path.join(root, "certs");
const staticDir = process.env.STATIC_DIR ?? path.join(root, "app", "dist");
const version = process.env.LANCHAT_VERSION ?? "0.10.0";

// Operator allow-list for bring-your-own-model AI assist. Empty (the default)
// means off and the Content-Security-Policy is unchanged. A bad entry stops
// the server here rather than being quietly dropped.
let aiOrigins: string[];
try {
  aiOrigins = parseAiOrigins(process.env.AI_ORIGINS);
} catch (error) {
  if (error instanceof AiOriginsError) {
    console.error(`[lanchat] ${error.message}`);
    process.exit(1);
  }
  throw error;
}

const key = readFileSync(path.join(certDir, "key.pem"));
const cert = readFileSync(path.join(certDir, "cert.pem"));

const linkPreviews = (process.env.LINK_PREVIEWS ?? "on").toLowerCase() !== "off";
const roomDiscovery = (process.env.ROOM_DISCOVERY ?? "on").toLowerCase() !== "off";
// Open signaling sockets allowed per address. The default suits a LAN; one machine running many
// test browsers needs more.
const maxSocketsPerIp = Number(process.env.MAX_SOCKETS_PER_IP) || 0;

let adminStore: AdminStore;
try {
  adminStore = AdminStore.open(dataDir);
} catch (error) {
  if (error instanceof AdminStoreError) {
    console.error(`[lanchat] ${error.message}`);
    console.error(`[lanchat] restore that file from a backup, or erase it with: admin reset`);
    process.exit(1);
  }
  throw error;
}
const auth = new AdminAuth(adminStore);

const store = new RoomStore();
store.manage({
  rooms: adminStore.data.rooms ?? [],
  isAdmin: (token) => auth.verify(token),
  save: (rooms) => {
    adminStore.data.rooms = rooms;
    try {
      adminStore.save();
    } catch (error) {
      // Keep serving; the next change tries again.
      console.error(`[lanchat] rooms could not be saved: ${(error as Error).message}`);
    }
  },
});
const staticHandler = serveStatic(staticDir, { aiOrigins });
const startedAt = Date.now();

const running = await startServer(store, {
  key,
  cert,
  port,
  linkPreviewer: new LinkPreviewer({ enabled: linkPreviews }),
  roomDiscovery,
  ...(maxSocketsPerIp ? { maxConnectionsPerIp: maxSocketsPerIp } : {}),
  admin: { auth, log: (line) => console.log(`[lanchat] ${line}`) },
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
          linkPreviews,
          roomDiscovery,
          aiOrigins,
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
console.log(`[lanchat] link previews ${linkPreviews ? "on (set LINK_PREVIEWS=off to stop all outbound requests)" : "off"}`);
console.log(`[lanchat] nearby rooms ${roomDiscovery ? "on (the admin opts each room in; set ROOM_DISCOVERY=off to disable)" : "off"}`);
console.log(
  `[lanchat] AI assist ${aiOrigins.length > 0 ? `allowed for ${aiOrigins.join(", ")}` : "off (set AI_ORIGINS to allow a model origin; see OPERATOR_RUNBOOK)"}`,
);
for (const address of lanAddresses) {
  console.log(`[lanchat] on the LAN: https://${address}:${running.port}`);
}

console.log(
  auth.isSetUp
    ? `[lanchat] admin passcode set; settings in ${dataDir}`
    : `[lanchat] no admin passcode yet: open https://localhost:${running.port} on this computer and choose Admin`,
);

const removePidFile = writePidFile(dataDir);

const shutdown = async () => {
  removePidFile();
  await running.stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);