// Checks a trusted hostname setup before people are sent to it, without starting LAN Chat:
//
//   LANCHAT_HOSTNAME=chat.example.com CERT_DIR=/path/to/managed-tls node scripts/check-hostname.mjs
//
// It asks what a phone on the Wi-Fi will ask: does the name lead to this computer, on a private
// address, and does a browser that knows only the public authorities accept the certificate? The
// second is tried for real, with a TLS connection on this computer. Exits 1 if anything fails.
//
// NODE_EXTRA_CA_CERTS adds authorities that your devices trust through management.

import { lookup } from "node:dns/promises";
import { readFileSync, statSync } from "node:fs";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { X509Certificate } from "node:crypto";
import tls from "node:tls";

const host = (process.env.LANCHAT_HOSTNAME ?? "").toLowerCase();
const dir = process.env.CERT_DIR ?? "certs";
let failed = false;
const say = (ok, text, fix = "") => {
  if (!ok) failed = true;
  console.log(`${ok ? "PASS" : "FAIL"} ${text}${!ok && fix ? `\n     ${fix}` : ""}`);
};
const isPrivate = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip) || /^f[cd]/i.test(ip);

if (!/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(host) || /\.(local|localhost)$/.test(host)) {
  console.error("Set LANCHAT_HOSTNAME to a DNS name you control, such as chat.example.com.");
  process.exit(1);
}

// ---------- the name ----------
try {
  const found = (await lookup(host, { all: true })).map((a) => a.address);
  const mine = Object.values(networkInterfaces()).flat().filter((i) => !i.internal).map((i) => i.address);
  say(found.every((ip) => mine.includes(ip)), `${host} leads to this computer (${found.join(", ")})`, `This computer has ${mine.filter((ip) => !ip.startsWith("fe80")).join(", ") || "no network address"}. Correct the DNS record, or run this on the server.`);
  say(found.every(isPrivate), "every address is private", "A public address would put the chat server on the internet.");
} catch (error) {
  say(false, `${host} has an address`, `${error.code ?? error.message}. Add the DNS record. Some routers drop public names that lead to private addresses ("DNS rebind protection"): allow this name there.`);
}

// ---------- the certificate ----------
let cert, key;
try {
  cert = readFileSync(path.join(dir, "cert.pem"));
  key = readFileSync(path.join(dir, "key.pem"));
} catch (error) {
  say(false, `cert.pem and key.pem are in ${dir}`, error.message);
}
if (cert && key) {
  say((statSync(path.join(dir, "key.pem")).mode & 0o077) === 0, "only this account can read key.pem", `chmod 600 "${path.join(dir, "key.pem")}"`);
  try {
    const leaf = new X509Certificate(cert);
    const days = Math.floor((Date.parse(leaf.validTo) - Date.now()) / 86_400_000);
    say(days >= 14, `the certificate lasts ${days} more days`, "Renew it, and check that renewal runs by itself.");
    const verdict = await handshake();
    say(verdict === "", `a browser accepts the certificate for ${host}`, `${verdict}. cert.pem must hold the certificate for this name first, then the issuer's intermediate certificates.`);
  } catch (error) {
    say(false, "the certificate and key can be used", error.message);
  }
}

/** "" when a client trusting only the usual authorities accepts it, or why not. */
function handshake() {
  return new Promise((resolve, reject) => {
    const server = tls.createServer({ cert, key }, (socket) => socket.end());
    server.on("error", reject);
    server.on("tlsClientError", () => {});
    server.listen(0, "127.0.0.1", () => {
      const done = (why) => {
        client.destroy();
        server.close();
        resolve(why);
      };
      const client = tls.connect({ port: server.address().port, host: "127.0.0.1", servername: host }, () => done(""));
      client.on("error", (error) => done(error.code ? `${error.code}: ${error.message}` : error.message));
    });
  });
}

console.log(failed ? "\nNot ready. Fix the lines marked FAIL and run this again." : `\nReady. Also open https://${host}:${process.env.PORT ?? 8443}/health on a phone on the Wi-Fi: this cannot see the DNS that phones use.`);
process.exit(failed ? 1 : 0);
