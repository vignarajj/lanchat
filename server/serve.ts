// Production entrypoint: one HTTPS origin serves the built Svelte app and
// the WSS signaling endpoint. No cloud, no CDN. The only outbound requests
// are link previews, explicitly enabled with LINK_PREVIEWS=on.

import { readFileSync, statSync } from "node:fs";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RoomStore } from "./src/rooms.ts";
import { PROTOCOL_VERSION } from "./src/protocol.ts";
import { isLinkLocal, serveStatic, startServer } from "./src/index.ts";
import { LinkPreviewer } from "./src/link-preview.ts";
import { AiOriginsError, parseAiOrigins } from "./src/ai-origins.ts";
import { AdminAuth } from "./src/admin.ts";
import { runAdminCli, writePidFile } from "./src/admin-cli.ts";
import { AdminStore, AdminStoreError } from "./src/admin-store.ts";
import { joinHostname, checkHostnameCertificate, certificateStatus, certificateWarnings, joinAddresses, type CertificateStatus, type JoinAddress } from "./src/certificate.ts";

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
const joinHost = joinHostname(process.env.LANCHAT_HOSTNAME);
const certDir = process.env.CERT_DIR ?? path.join(root, "certs");
const staticDir = process.env.STATIC_DIR ?? path.join(root, "app", "dist");
const version = process.env.LANCHAT_VERSION ?? "0.13.0";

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

const certFiles = ["key.pem", "cert.pem", "ca.pem"].map((name) => path.join(certDir, name));
const readCertificates = () => {
  const key = readFileSync(certFiles[0]!);
  const cert = readFileSync(certFiles[1]!);
  // With a local authority (scripts/gen-certs.sh), devices are given the authority's certificate, so a
  // renewed server certificate needs nothing done on them.
  if (joinHost) checkHostnameCertificate(cert, joinHost);
  let trust: Buffer | undefined;
  try {
    trust = readFileSync(certFiles[2]!);
  } catch {
    trust = undefined;
  }
  return { key, cert, trust };
};
const { key, cert, trust } = readCertificates();
const certStamp = () => certFiles.map((file) => { try { return statSync(file).mtimeMs; } catch { return 0; } }).join(",");
let loadedStamp = certStamp();

// How the certificate stands, against the addresses this computer has now. Recomputed when asked, not
// stored, so the day count is never stale.
let currentCert = cert;
const lanNow = () => joinHost ? [joinHost] : Object.values(networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal && !isLinkLocal(i.address)).map((i) => i!.address);
const addresses = (): JoinAddress[] => {
  try {
    return joinAddresses(currentCert, lanNow(), running.port);
  } catch {
    return [];
  }
};
const certificate = (): CertificateStatus | undefined => {
  try {
    return certificateStatus(currentCert, lanNow());
  } catch {
    return undefined;
  }
};

const linkPreviews = process.env.LINK_PREVIEWS?.toLowerCase() === "on";
const roomDiscovery = (process.env.ROOM_DISCOVERY ?? "on").toLowerCase() !== "off";
// An IP can represent many people behind NAT. Restrict it only by explicit operator choice.
const onePerDevice = process.env.ONE_USER_PER_IP?.toLowerCase() === "on";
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
  people: adminStore.data.people ?? [],
  savePeople: (people) => {
    adminStore.data.people = people;
    try {
      adminStore.save();
    } catch (error) {
      console.error(`[lanchat] people could not be saved: ${(error as Error).message}`);
    }
  },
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
  ...(trust ? { trustCert: trust } : {}),
  port,
  ...(joinHost ? { joinHost } : {}),
  linkPreviewer: new LinkPreviewer({ enabled: linkPreviews }),
  roomDiscovery,
  onePerDevice,
  ...(maxSocketsPerIp ? { maxConnectionsPerIp: maxSocketsPerIp } : {}),
  admin: { auth, log: (line) => console.log(`[lanchat] ${line}`), certificate, addresses },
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
          certificate: certificate(),
        }),
      );
      return;
    }
    staticHandler(req, res);
  },
});

const appHost = joinHost ?? "localhost";

console.log(`[lanchat] v${version} protocol v${PROTOCOL_VERSION}`);
console.log(`[lanchat] app + signaling on https://${appHost}:${running.port}`);
console.log(`[lanchat] link previews ${linkPreviews ? "on (set LINK_PREVIEWS=off to stop all outbound requests)" : "off"}`);
console.log(`[lanchat] nearby rooms ${roomDiscovery ? "on (the admin opts each room in; set ROOM_DISCOVERY=off to disable)" : "off"}`);
console.log(`[lanchat] one user per IP ${onePerDevice ? "on (a second name from the same address is refused; set ONE_USER_PER_IP=off to allow it)" : "off"}`);
console.log(
  `[lanchat] AI assist ${aiOrigins.length > 0 ? `allowed for ${aiOrigins.join(", ")}` : "off (set AI_ORIGINS to allow a model origin; see OPERATOR_RUNBOOK)"}`,
);
for (const address of lanNow()) {
  console.log(`[lanchat] on the LAN: https://${address}:${running.port}`);
}

console.log(
  auth.isSetUp
    ? `[lanchat] admin passcode set; settings in ${dataDir}`
    : `[lanchat] no admin passcode yet: open https://${appHost}:${running.port}/admin on this computer`,
);

const warnAboutCertificate = (): void => {
  const status = certificate();
  if (!status) return console.warn("[lanchat] the certificate could not be read");
  for (const line of certificateWarnings(status, !!joinHost)) console.warn(`[lanchat] ${line}`);
};
warnAboutCertificate();

// A renewed certificate (scripts/gen-certs.sh --if-needed) is used for new connections without a
// restart: on SIGHUP, and when the files change (checked every 10 minutes). People already connected
// keep their connection.
const reloadCertificate = (why: string): void => {
  try {
    const fresh = readCertificates();
    running.setCertificate(fresh.key, fresh.cert, fresh.trust);
    currentCert = fresh.cert;
    loadedStamp = certStamp();
    console.log(`[lanchat] certificate reloaded (${why})`);
    warnAboutCertificate();
  } catch (error) {
    console.error(`[lanchat] certificate not reloaded, still using the old one: ${(error as Error).message}`);
  }
};
process.on("SIGHUP", () => reloadCertificate("SIGHUP"));
const certTimer = setInterval(() => {
  if (certStamp() !== loadedStamp) reloadCertificate("files changed");
}, Number(process.env.CERT_CHECK_MS) || 10 * 60 * 1000);
certTimer.unref();
// The expiry warning repeats daily, so a server that runs for months does not go quiet about it.
setInterval(warnAboutCertificate, 24 * 60 * 60 * 1000).unref();

const removePidFile = writePidFile(dataDir);

const shutdown = async () => {
  removePidFile();
  await running.stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
