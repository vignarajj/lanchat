// The certificate's own health report, and renewing it without restarting the server.

import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:https";
import { tmpdir } from "node:os";
import path from "node:path";
import { TLSSocket, connect as tlsConnect } from "node:tls";
import { X509Certificate } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkHostnameCertificate, joinHostname, RENEW_WARNING_DAYS, certificateStatus, certificateWarnings, joinAddresses } from "../src/certificate.ts";
import { CERT_PATH, startServer, type RunningServer } from "../src/index.ts";
import { AdminAuth } from "../src/admin.ts";
import { AdminStore } from "../src/admin-store.ts";
import { RoomStore } from "../src/rooms.ts";

let scratch: string;
const file = (name: string): Buffer => readFileSync(path.join(scratch, name));

function makeCert(name: string, days: number, san: string): void {
  execSync(
    `openssl req -x509 -newkey rsa:2048 -keyout ${scratch}/${name}-key.pem -out ${scratch}/${name}.pem -days ${days} -nodes -subj "/CN=${name}" -addext "subjectAltName=${san}"`,
    { stdio: "ignore" },
  );
}

beforeAll(() => {
  scratch = mkdtempSync(path.join(tmpdir(), "lanchat-cert-"));
  makeCert("host", 10, "DNS:chat.example.com,DNS:*.team.example.com");
  makeCert("fine", 365, "DNS:localhost,IP:127.0.0.1,IP:192.168.1.20");
  makeCert("soon", 5, "DNS:localhost,IP:127.0.0.1");
  makeCert("fresh", 365, "DNS:localhost,IP:127.0.0.1");
  makeCert("trust", 3650, "DNS:localhost");
});

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("managed hostname", () => {
  it("only accepts a DNS name and keeps IP mode opt-in free", () => {
    expect(joinHostname(undefined)).toBeUndefined();
    expect(joinHostname("Chat.Example.com")).toBe("chat.example.com");
    for (const name of ["", "localhost", "chat.local", "chat.localhost", "192.0.2.10", "127.1", "https://chat.example.com", "a.b:443", "a.b/c", "a..b", "a@b.c", "-a.b", "*.example.org"]) {
      expect(() => joinHostname(name)).toThrow(/LANCHAT_HOSTNAME/);
    }
  });

  it("requires a matching DNS SAN and valid dates, including on replacement", () => {
    const leaf = file("host.pem");
    const host = "chat.example.com";
    checkHostnameCertificate(leaf, host);
    checkHostnameCertificate(leaf, "chat.team.example.com");
    expect(() => checkHostnameCertificate(leaf, "a.b.team.example.com")).toThrow(/cover/);
    expect(() => checkHostnameCertificate(file("fine.pem"), host)).toThrow(/cover/);
    expect(() => checkHostnameCertificate(leaf, host, 0)).toThrow(/validity/);
    expect(() => checkHostnameCertificate(leaf, host, Date.now() + 11 * 86400000)).toThrow(/validity/);
    expect(joinAddresses(leaf, [host], 8443)).toEqual([{ address: host, url: "https://chat.example.com:8443", covered: true }]);
    const status = certificateStatus(leaf, [host]);
    expect(status.coversAddresses).toBe(true);
    expect(certificateWarnings(status, true).join(" ")).toContain("issuer");
    expect(certificateWarnings(status, true).join(" ")).not.toContain("gen:certs");
  });
});

describe("joinAddresses", () => {
  it("lists each address as people open it and says which the certificate names", () => {
    const rows = joinAddresses(file("fine.pem"), ["192.168.1.20", "10.0.0.9"], 8443);
    expect(rows).toEqual([
      { address: "192.168.1.20", url: "https://192.168.1.20:8443", covered: true },
      { address: "10.0.0.9", url: "https://10.0.0.9:8443", covered: false },
    ]);
  });

  it("names an address once, and lists none for a computer with no network", () => {
    expect(joinAddresses(file("fine.pem"), ["192.168.1.20", "192.168.1.20"], 8443)).toHaveLength(1);
    expect(joinAddresses(file("fine.pem"), [], 8443)).toEqual([]);
  });

  it("refuses something that is not a certificate", () => {
    expect(() => joinAddresses(Buffer.from("nope"), ["192.168.1.20"], 8443)).toThrow();
  });
});

describe("certificateStatus", () => {
  it("counts the days left and finds the addresses it names", () => {
    const status = certificateStatus(file("fine.pem"), ["127.0.0.1", "192.168.1.20"]);
    expect(status.daysLeft).toBeGreaterThanOrEqual(364);
    expect(status.daysLeft).toBeLessThanOrEqual(365);
    expect(status.coversAddresses).toBe(true);
    expect(status.missingAddresses).toEqual([]);
    expect(new Date(status.expires).getTime()).toBeGreaterThan(Date.now());
    expect(certificateWarnings(status)).toEqual([]);
  });

  it("reports an address the certificate does not name", () => {
    const status = certificateStatus(file("fine.pem"), ["192.168.1.20", "10.0.0.9"]);
    expect(status.coversAddresses).toBe(false);
    expect(status.missingAddresses).toEqual(["10.0.0.9"]);
    expect(certificateWarnings(status).join(" ")).toContain("10.0.0.9");
  });

  it("warns inside the last two weeks, and says it has ended afterwards", () => {
    const soon = certificateStatus(file("soon.pem"), ["127.0.0.1"]);
    expect(soon.daysLeft).toBeLessThanOrEqual(RENEW_WARNING_DAYS);
    expect(certificateWarnings(soon)[0]).toMatch(/ends in [45] days/);
    expect(certificateWarnings(soon).at(-1)).toContain("gen:certs");

    const later = certificateStatus(file("soon.pem"), ["127.0.0.1"], new Date(Date.now() + 9 * 86_400_000));
    expect(later.daysLeft).toBeLessThan(0);
    expect(certificateWarnings(later)[0]).toMatch(/ended \d+ days? ago/);
  });

  it("refuses something that is not a certificate", () => {
    expect(() => certificateStatus(Buffer.from("nope"), [])).toThrow();
  });
});

describe("hostname HTTPS endpoints", () => {
  it("serves the configured hostname and omits the local trust download", async () => {
    const host = "chat.example.com";
    const cert = file("host.pem");
    const server = await startServer(new RoomStore(), {
      key: file("host-key.pem"), cert, joinHost: host,
      admin: { auth: new AdminAuth(AdminStore.memory()) },
    });
    const get = (url: string, authority = host) => new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = request({
        hostname: "127.0.0.1", servername: host, port: server.port, path: url,
        ca: cert, headers: { host: authority + ":" + server.port },
      }, (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode!, body }));
      });
      req.on("error", reject);
      req.end();
    });
    try {
      expect(JSON.parse((await get("/config")).body).managedTls).toBe(true);
      expect(JSON.parse((await get("/lan-addresses")).body).addresses).toEqual([host]);
      expect((await get(CERT_PATH)).status).toBe(404);
      expect((await get("/config", "another.example.com")).status).toBe(421);
    } finally {
      await server.stop();
    }
  });
});

describe("renewing without a restart", () => {
  let server: RunningServer;

  const servedSerial = (): Promise<string> =>
    new Promise((resolve, reject) => {
      const socket: TLSSocket = tlsConnect({ host: "127.0.0.1", port: server.port, rejectUnauthorized: false }, () => {
        const raw = socket.getPeerCertificate().raw;
        socket.end();
        resolve(new X509Certificate(raw).serialNumber);
      });
      socket.on("error", reject);
    });

  const download = (): Promise<string> =>
    new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: server.port, path: CERT_PATH, rejectUnauthorized: false }, (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve(body));
      });
      req.on("error", reject);
      req.end();
    });

  beforeAll(async () => {
    server = await startServer(new RoomStore(), {
      key: file("soon-key.pem"),
      cert: file("soon.pem"),
    });
  });
  afterAll(() => server.stop());

  it("hands new connections the renewed certificate, and keeps the first until then", async () => {
    const before = await servedSerial();
    expect(before).toBe(new X509Certificate(file("soon.pem")).serialNumber);
    expect(await download()).toBe(`${file("soon.pem").toString("utf8").trim()}\n`);

    server.setCertificate(file("fresh-key.pem"), file("fresh.pem"));
    const after = await servedSerial();
    expect(after).toBe(new X509Certificate(file("fresh.pem")).serialNumber);
    expect(after).not.toBe(before);
    expect(await download()).toBe(`${file("fresh.pem").toString("utf8").trim()}\n`);
  });

  it("offers devices the authority rather than the server certificate when there is one", async () => {
    server.setCertificate(file("fresh-key.pem"), file("fresh.pem"), file("trust.pem"));
    expect(await servedSerial()).toBe(new X509Certificate(file("fresh.pem")).serialNumber);
    const offered = await download();
    expect(offered).toBe(`${file("trust.pem").toString("utf8").trim()}\n`);
    expect(offered).not.toContain("PRIVATE KEY");
  });
});
