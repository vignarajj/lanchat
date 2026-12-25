// The preflight for a trusted hostname, run as an operator runs it.
import { execFile, execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "lanchat-host-"));
const script = path.resolve(import.meta.dirname, "../../scripts/check-hostname.mjs");
const at = (name: string) => path.join(dir, name);
const openssl = (...args: string[]) => execFileSync("openssl", args, { stdio: "ignore" });

beforeAll(() => {
  openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", at("ca-key.pem"), "-out", at("ca.pem"), "-days", "90", "-subj", "/CN=Test authority");
  openssl("req", "-new", "-newkey", "rsa:2048", "-nodes", "-keyout", at("key.pem"), "-out", at("csr.pem"), "-subj", "/CN=chat");
  writeFileSync(at("ext.cnf"), "subjectAltName=DNS:chat.example.invalid\n");
  openssl("x509", "-req", "-in", at("csr.pem"), "-CA", at("ca.pem"), "-CAkey", at("ca-key.pem"), "-set_serial", "7", "-out", at("cert.pem"), "-days", "60", "-extfile", at("ext.cnf"));
  chmodSync(at("key.pem"), 0o600);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function check(env: Record<string, string>): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [script], { env: { ...process.env, CERT_DIR: dir, ...env } }, (error, stdout, stderr) =>
      resolve({ code: error ? Number(error.code) : 0, out: stdout + stderr }));
  });
}

describe("check-hostname", () => {
  it("accepts a certificate only when its authority is trusted, and reports a name without an address", async () => {
    // .invalid never resolves, so the name always fails here and the certificate is judged by itself.
    const trusted = await check({ LANCHAT_HOSTNAME: "chat.example.invalid", NODE_EXTRA_CA_CERTS: at("ca.pem") });
    expect(trusted.out).toContain("PASS a browser accepts the certificate");
    expect(trusted.out).toContain("FAIL chat.example.invalid has an address");
    expect(trusted.code).toBe(1);
    const unknown = await check({ LANCHAT_HOSTNAME: "chat.example.invalid", NODE_EXTRA_CA_CERTS: "" });
    expect(unknown.out).toContain("FAIL a browser accepts the certificate");
  });
  it("refuses a certificate for another name", async () => {
    const other = await check({ LANCHAT_HOSTNAME: "other.example.invalid", NODE_EXTRA_CA_CERTS: at("ca.pem") });
    expect(other.out).toContain("FAIL a browser accepts the certificate for other.example.invalid");
  });
  it("asks for a name when there is none", async () => {
    for (const name of ["", "192.168.1.5", "chat.local", "https://chat.example.com"]) {
      expect((await check({ LANCHAT_HOSTNAME: name })).out).toContain("Set LANCHAT_HOSTNAME");
    }
  });
});
