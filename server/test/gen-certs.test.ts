// scripts/gen-certs.sh replaces only certificates that it (or its older self) made. A certificate the
// operator put in the folder is theirs: the service runs the script at every start.

import { execFileSync, spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, chmodSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = path.resolve(import.meta.dirname, "../../scripts/gen-certs.sh");
const SLOW = 60_000; // a new authority is a 3072-bit key

let dir: string;
const at = (name: string) => path.join(dir, name);
const read = (name: string) => readFileSync(at(name), "utf8");
const issuer = () => new X509Certificate(readFileSync(at("cert.pem"))).issuer;

function run(...args: string[]) {
  const done = spawnSync("bash", [SCRIPT, ...args], { env: { ...process.env, CERT_DIR: dir }, encoding: "utf8" });
  return { status: done.status, output: `${done.stdout}${done.stderr}` };
}

/** A self-signed certificate made by someone else, or by the first version of the script. */
function selfSigned(commonName: string): void {
  execFileSync(
    "openssl",
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", at("key.pem"), "-out", at("cert.pem"), "-days", "200", "-subj", `/CN=${commonName}`],
    { stdio: "ignore" },
  );
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "lanchat-gen-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("gen-certs.sh and a certificate of your own", () => {
  it("is left alone when the service starts, folder and all", () => {
    selfSigned("chat.example.com");
    chmodSync(dir, 0o755);
    const before = [read("cert.pem"), read("key.pem")];
    const { status, output } = run("--if-needed");
    expect(status).toBe(0);
    expect(output).toContain("left as it is");
    expect([read("cert.pem"), read("key.pem")]).toEqual(before);
    expect(existsSync(at("ca.pem"))).toBe(false);
    expect(statSync(dir).mode & 0o777).toBe(0o755);
  });

  it("is not replaced by a plain run either, which says how to switch", () => {
    selfSigned("chat.example.com");
    const before = [read("cert.pem"), read("key.pem")];
    const { status, output } = run();
    expect(status).not.toBe(0);
    expect(output).toContain("move cert.pem and key.pem");
    expect([read("cert.pem"), read("key.pem")]).toEqual(before);
  });

  it("is left alone when it was put over one of ours, beside our authority", () => {
    expect(run().status).toBe(0);
    selfSigned("chat.example.com");
    const before = [read("cert.pem"), read("key.pem"), read("ca.pem")];
    expect(run("--if-needed").status).toBe(0);
    expect([read("cert.pem"), read("key.pem"), read("ca.pem")]).toEqual(before);
  }, SLOW);

  it("is left alone when openssl cannot read it", () => {
    writeFileSync(at("cert.pem"), "not a PEM certificate");
    writeFileSync(at("key.pem"), "not a PEM key");
    expect(run("--if-needed").status).toBe(0);
    expect(read("cert.pem")).toBe("not a PEM certificate");
    expect(read("key.pem")).toBe("not a PEM key");
  });
});

describe("gen-certs.sh and its own certificates", () => {
  it("makes them in an empty folder, keeps a good one, and renews on a plain run", () => {
    expect(run("--if-needed").status).toBe(0);
    expect(issuer()).toContain("LAN Chat local authority");
    const first = [read("cert.pem"), read("ca.pem")];

    const again = run("--if-needed");
    expect(again.output).toContain("is fine");
    expect(read("cert.pem")).toBe(first[0]);

    expect(run().status).toBe(0);
    expect(read("cert.pem")).not.toBe(first[0]);
    expect(read("ca.pem")).toBe(first[1]);
  }, SLOW);

  it("gives every new authority a name of its own", () => {
    // Firefox cannot get past the error on a server whose authority is named like one already trusted.
    expect(run().status).toBe(0);
    const first = issuer();
    rmSync(at("ca.pem"));
    rmSync(at("ca-key.pem"));
    expect(run().status).toBe(0);
    expect(issuer()).not.toBe(first);
  }, SLOW);

  it("renews one of ours that is about to end", () => {
    expect(run().status).toBe(0);
    execFileSync("openssl", ["req", "-new", "-newkey", "rsa:2048", "-nodes", "-keyout", at("key.pem"), "-out", at("s.csr"), "-subj", "/CN=lanchat"], { stdio: "ignore" });
    writeFileSync(at("e.cnf"), "subjectAltName=DNS:localhost,IP:127.0.0.1\n");
    execFileSync("openssl", ["x509", "-req", "-in", at("s.csr"), "-CA", at("ca.pem"), "-CAkey", at("ca-key.pem"), "-set_serial", "0x77", "-out", at("cert.pem"), "-days", "4", "-extfile", at("e.cnf")], { stdio: "ignore" });
    const { status, output } = run("--if-needed");
    expect(status).toBe(0);
    expect(output).toContain("ends within 30 days");
    expect(Date.parse(new X509Certificate(readFileSync(at("cert.pem"))).validTo) - Date.now()).toBeGreaterThan(300 * 86_400_000);
  }, SLOW);

  it("still upgrades the self-signed certificate the first version made", () => {
    selfSigned("lanchat-spike");
    expect(run("--if-needed").status).toBe(0);
    expect(issuer()).toContain("LAN Chat local authority");
    expect(existsSync(at("ca.pem"))).toBe(true);
  }, SLOW);
});
