// Back up and restore everything that makes this server this server: what the admin set
// (data/admin.json) and the certificates (certs/). Messages and files never reach the server,
// so none are in it. No dependencies: Node and the system tar.
//
//   node scripts/backup.mjs create [--out DIR] [--keep N]   write lanchat-backup-<time>.tar.gz
//   node scripts/backup.mjs verify  <archive>               check it is whole and usable
//   node scripts/backup.mjs restore <archive> [--force]     put it back (the server must be stopped)
//   node scripts/backup.mjs selftest                        make, verify and restore a backup of test data
//
//   --data DIR   the data folder   (default: $DATA_DIR, else <here>/data)
//   --certs DIR  the certificates  (default: $CERT_DIR, else <here>/certs)
//   --out DIR    where backups go  (default: <here>/backups)
//   --keep N     after creating, delete all but the newest N backups in --out
//
// The archive holds the certificate authority's PRIVATE KEY. Keep it as private as the server.

import { createHash, createPrivateKey, X509Certificate } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STAMP = /^lanchat-backup-\d{8}-\d{6}\.tar\.gz$/;

/** The only files an archive may hold, and where each goes. */
const MEMBERS = [
  { name: "data/admin.json", dir: "data", file: "admin.json", mode: 0o600, required: false },
  { name: "certs/ca.pem", dir: "certs", file: "ca.pem", mode: 0o644, required: false },
  { name: "certs/ca-key.pem", dir: "certs", file: "ca-key.pem", mode: 0o600, required: false },
  { name: "certs/cert.pem", dir: "certs", file: "cert.pem", mode: 0o644, required: false },
  { name: "certs/key.pem", dir: "certs", file: "key.pem", mode: 0o600, required: false },
];

class Problem extends Error {}
const lstatExists = (p) => {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
};
const fail = (message) => {
  throw new Problem(message);
};
const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

function options(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--force") out.force = true;
    else if (["--data", "--certs", "--out", "--keep"].includes(arg)) {
      const value = argv[++i];
      if (!value) fail(`${arg} needs a value`);
      out[arg.slice(2)] = value;
    } else if (arg.startsWith("--")) fail(`unknown option ${arg}`);
    else out._.push(arg);
  }
  return out;
}

function folders(opt) {
  return {
    data: path.resolve(opt.data ?? process.env.DATA_DIR ?? path.join(here, "data")),
    certs: path.resolve(opt.certs ?? process.env.CERT_DIR ?? path.join(here, "certs")),
    out: path.resolve(opt.out ?? path.join(here, "backups")),
  };
}

function stamp(now = new Date()) {
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

// ---- create ---------------------------------------------------------------------------------

function create(opt) {
  const where = folders(opt);
  const staging = mkdtempSync(path.join(tmpdir(), "lanchat-backup-"));
  try {
    const files = [];
    for (const m of MEMBERS) {
      const source = path.join(where[m.dir], m.file);
      if (!existsSync(source)) continue;
      const bytes = readFileSync(source);
      mkdirSync(path.join(staging, m.dir), { recursive: true });
      writeFileSync(path.join(staging, m.name), bytes);
      files.push({ name: m.name, bytes: bytes.length, sha256: sha256(bytes) });
    }
    if (files.length === 0) fail(`nothing to back up: no files in ${where.data} or ${where.certs}`);
    const missing = MEMBERS.filter((m) => !files.some((f) => f.name === m.name)).map((m) => m.name);
    writeFileSync(
      path.join(staging, "manifest.json"),
      `${JSON.stringify({ format: 1, createdAt: new Date().toISOString(), files }, null, 2)}\n`,
    );
    mkdirSync(where.out, { recursive: true, mode: 0o700 });
    const target = path.join(where.out, `lanchat-backup-${stamp()}.tar.gz`);
    const temp = `${target}.partial`;
    execFileSync("tar", ["-czf", temp, "-C", staging, "manifest.json", ...files.map((f) => f.name)]);
    chmodSync(temp, 0o600);
    renameSync(temp, target);
    console.log(`Backup written: ${target} (${files.length} files, ${statSync(target).size} bytes)`);
    if (missing.length) console.log(`Not present, so not included: ${missing.join(", ")}`);
    if (opt.keep !== undefined) prune(where.out, Number(opt.keep));
    return target;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function prune(dir, keep) {
  if (!Number.isInteger(keep) || keep < 1) fail("--keep needs a whole number of 1 or more");
  const mine = readdirSync(dir).filter((n) => STAMP.test(n)).sort();
  for (const old of mine.slice(0, Math.max(0, mine.length - keep))) {
    unlinkSync(path.join(dir, old));
    console.log(`Removed old backup ${old}`);
  }
}

// ---- verify ---------------------------------------------------------------------------------

/** Unpack into a fresh folder, refusing anything but the files an archive may hold. */
function unpack(archive) {
  if (!existsSync(archive)) fail(`${archive} does not exist`);
  let listing;
  try {
    listing = execFileSync("tar", ["-tzf", archive], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean);
  } catch {
    fail("it is not a readable archive (damaged or not a .tar.gz)");
  }
  const allowed = new Set(["manifest.json", ...MEMBERS.map((m) => m.name)]);
  for (const entry of listing) {
    const clean = entry.replace(/^\.\//, "");
    if (clean.endsWith("/") ? !["data/", "certs/"].includes(clean) : !allowed.has(clean)) fail(`it holds an unexpected entry: ${entry}`);
  }
  const dir = mkdtempSync(path.join(tmpdir(), "lanchat-restore-"));
  execFileSync("tar", ["-xzf", archive, "-C", dir]);
  // Only plain files: a link under an allowed name would make a restore read or write somewhere else.
  for (const name of allowed) {
    const full = path.join(dir, name);
    if (existsSync(full) || lstatExists(full)) {
      if (!lstatSync(full).isFile()) {
        rmSync(dir, { recursive: true, force: true });
        fail(`it holds ${name} as something other than a plain file`);
      }
    }
  }
  return dir;
}

function checkAdminFile(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    fail("data/admin.json is not valid JSON");
  }
  if (!data || typeof data !== "object" || data.version !== 1) fail("data/admin.json is not a version 1 admin file");
  if (data.rooms !== undefined && !Array.isArray(data.rooms)) fail("data/admin.json: the room list is damaged");
  if (data.passcode !== undefined && !(typeof data.passcode?.salt === "string" && typeof data.passcode?.hash === "string")) {
    fail("data/admin.json: the passcode entry is damaged");
  }
  return `${data.rooms?.length ?? 0} room(s), admin passcode ${data.passcode ? "set" : "not set"}`;
}

/** Throws a Problem naming what is wrong; returns a report and the unpacked folder otherwise. */
function inspect(archive) {
  const dir = unpack(archive);
  try {
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8"));
    } catch {
      fail("manifest.json is missing or damaged");
    }
    if (manifest.format !== 1 || !Array.isArray(manifest.files)) fail("manifest.json is not a format 1 manifest");
    const report = [`made ${manifest.createdAt}`];
    const have = new Map();
    for (const entry of manifest.files) {
      if (!MEMBERS.some((m) => m.name === entry.name)) fail(`the manifest lists an unexpected file: ${entry.name}`);
      const full = path.join(dir, entry.name);
      if (!existsSync(full)) fail(`${entry.name} is listed but missing`);
      const bytes = readFileSync(full);
      if (bytes.length !== entry.bytes || sha256(bytes) !== entry.sha256) fail(`${entry.name} does not match its checksum (the archive is damaged or was changed)`);
      have.set(entry.name, bytes);
    }
    if (have.has("data/admin.json")) report.push(checkAdminFile(have.get("data/admin.json").toString("utf8")));
    else report.push("no admin settings in it");
    const ca = have.get("certs/ca.pem");
    const cert = have.get("certs/cert.pem");
    const key = have.get("certs/key.pem");
    try {
      if (cert && key && !new X509Certificate(cert).checkPrivateKey(createPrivateKey(key))) fail("certs/key.pem is not the key of certs/cert.pem");
      if (cert && ca && !new X509Certificate(cert).verify(new X509Certificate(ca).publicKey)) fail("certs/cert.pem was not signed by certs/ca.pem");
      if (cert) {
        const days = Math.floor((new Date(new X509Certificate(cert).validTo).getTime() - Date.now()) / 86_400_000);
        report.push(days < 0 ? `server certificate ended ${-days} day(s) ago (renew: pnpm gen:certs --if-needed)` : `server certificate has ${days} day(s) left`);
      } else report.push("no server certificate in it");
    } catch (error) {
      if (error instanceof Problem) throw error;
      fail(`a certificate or key in it cannot be read: ${error.message}`);
    }
    return { dir, report, files: [...have.keys()] };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

function verify(archive) {
  if (!archive) fail("verify needs the archive to check");
  const { dir, report } = inspect(path.resolve(archive));
  rmSync(dir, { recursive: true, force: true });
  console.log(`OK ${archive}`);
  for (const line of report) console.log(`  ${line}`);
}

// ---- restore --------------------------------------------------------------------------------

function serverRunning(dataDir) {
  try {
    const pid = Number(readFileSync(path.join(dataDir, "server.pid"), "utf8").trim());
    if (!Number.isInteger(pid) || pid <= 0) return false;
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function restore(archive, opt) {
  if (!archive) fail("restore needs the archive to restore");
  const where = folders(opt);
  if (serverRunning(where.data)) fail(`the server is running (see ${path.join(where.data, "server.pid")}). Stop it first: it would write its own settings over the restored ones.`);
  const { dir, report, files } = inspect(path.resolve(archive));
  try {
    const plan = files.map((name) => {
      const m = MEMBERS.find((x) => x.name === name);
      const target = path.join(where[m.dir], m.file);
      const incoming = readFileSync(path.join(dir, name));
      const existing = existsSync(target) ? readFileSync(target) : null;
      return { m, target, incoming, existing, differs: existing !== null && !existing.equals(incoming) };
    });
    const clash = plan.filter((p) => p.differs);
    if (clash.length > 0 && !opt.force) {
      fail(`these would be replaced: ${clash.map((p) => p.target).join(", ")}. Run again with --force to replace them (the old ones are kept beside them as *.before-restore-<time>).`);
    }
    const at = stamp();
    for (const p of plan) {
      mkdirSync(path.dirname(p.target), { recursive: true, mode: 0o700 });
      if (p.differs) {
        copyFileSync(p.target, `${p.target}.before-restore-${at}`);
        console.log(`Kept the old ${path.basename(p.target)} as ${path.basename(p.target)}.before-restore-${at}`);
      }
      if (p.existing && !p.differs) continue;
      const temp = `${p.target}.restoring`;
      writeFileSync(temp, p.incoming, { mode: p.m.mode });
      chmodSync(temp, p.m.mode);
      renameSync(temp, p.target);
      console.log(`Restored ${p.target}`);
    }
    console.log("Restored. Start the server. Devices that trusted the authority need nothing.");
    for (const line of report) console.log(`  ${line}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- selftest -------------------------------------------------------------------------------

function selftest() {
  const root = mkdtempSync(path.join(tmpdir(), "lanchat-backup-selftest-"));
  const results = [];
  const check = (name, ok) => {
    results.push(ok);
    console.log(`  ${ok ? "PASS" : "FAIL"} ${name}`);
  };
  const expectProblem = (name, fn, mention) => {
    try {
      fn();
      check(name, false);
    } catch (error) {
      check(name, error instanceof Problem && (!mention || error.message.includes(mention)));
      if (!(error instanceof Problem)) console.log(`    unexpected: ${error.stack}`);
    }
  };
  const quiet = (fn) => {
    const log = console.log;
    console.log = () => {};
    try {
      return fn();
    } finally {
      console.log = log;
    }
  };
  try {
    const data = path.join(root, "data");
    const certs = path.join(root, "certs");
    const out = path.join(root, "backups");
    mkdirSync(data, { recursive: true });
    const admin = {
      version: 1,
      passcode: { salt: "ab".repeat(16), hash: "cd".repeat(32) },
      rooms: [{ code: "ABC234", name: "Floor 3", visible: true, locked: false, members: [], removed: [], people: [] }],
    };
    writeFileSync(path.join(data, "admin.json"), `${JSON.stringify(admin)}\n`);
    execFileSync("bash", [path.join(here, "scripts", "gen-certs.sh")], { env: { ...process.env, CERT_DIR: certs }, stdio: "ignore" });
    const opt = { data, certs, out };

    console.log("backup selftest");
    const archive = quiet(() => create({ ...opt, keep: "2" }));
    check("an archive is written, readable only by its owner", existsSync(archive) && (statSync(archive).mode & 0o077) === 0);
    quiet(() => verify(archive));
    check("it verifies", true);

    // Altered content must be caught: change one byte of admin.json inside a repacked archive.
    const bad = mkdtempSync(path.join(tmpdir(), "lanchat-backup-bad-"));
    execFileSync("tar", ["-xzf", archive, "-C", bad]);
    writeFileSync(path.join(bad, "data", "admin.json"), `${JSON.stringify({ ...admin, rooms: [] })}\n`);
    const altered = path.join(root, "altered.tar.gz");
    execFileSync("tar", ["-czf", altered, "-C", bad, "manifest.json", "data/admin.json", ...MEMBERS.slice(1).map((m) => m.name)]);
    rmSync(bad, { recursive: true, force: true });
    expectProblem("a changed file is caught by its checksum", () => verify(altered), "checksum");
    writeFileSync(path.join(root, "junk.tar.gz"), "not an archive");
    expectProblem("something that is not an archive is refused", () => verify(path.join(root, "junk.tar.gz")), "archive");
    const traversal = mkdtempSync(path.join(tmpdir(), "lanchat-backup-trav-"));
    writeFileSync(path.join(traversal, "evil.txt"), "x");
    const evil = path.join(root, "evil.tar.gz");
    execFileSync("tar", ["-czf", evil, "-C", traversal, "evil.txt"]);
    rmSync(traversal, { recursive: true, force: true });
    expectProblem("an archive with files it should not have is refused", () => verify(evil), "unexpected");
    const linkDir = mkdtempSync(path.join(tmpdir(), "lanchat-backup-link-"));
    mkdirSync(path.join(linkDir, "data"));
    symlinkSync(path.join(root, "evil.tar.gz"), path.join(linkDir, "data", "admin.json"));
    writeFileSync(path.join(linkDir, "manifest.json"), JSON.stringify({ format: 1, createdAt: "x", files: [] }));
    const linked = path.join(root, "linked.tar.gz");
    execFileSync("tar", ["-czf", linked, "-C", linkDir, "manifest.json", "data/admin.json"]);
    rmSync(linkDir, { recursive: true, force: true });
    expectProblem("an archive whose file is really a link is refused", () => verify(linked), "plain file");

    // Restore into empty folders and compare byte for byte.
    const fresh = { data: path.join(root, "new", "data"), certs: path.join(root, "new", "certs") };
    quiet(() => restore(archive, fresh));
    const same = MEMBERS.every((m) => {
      const original = path.join(m.dir === "data" ? data : certs, m.file);
      const restored = path.join(fresh[m.dir], m.file);
      return readFileSync(original).equals(readFileSync(restored));
    });
    check("restoring into empty folders brings back every file exactly", same);
    check("private keys come back readable only by their owner", (statSync(path.join(fresh.certs, "ca-key.pem")).mode & 0o077) === 0 && (statSync(path.join(fresh.data, "admin.json")).mode & 0o077) === 0);

    // Restoring over different files needs --force, and keeps the old ones.
    writeFileSync(path.join(fresh.data, "admin.json"), `${JSON.stringify({ version: 1 })}\n`);
    expectProblem("restoring over different settings is refused without --force", () => restore(archive, fresh), "--force");
    quiet(() => restore(archive, { ...fresh, force: true }));
    check("with --force the settings are replaced", JSON.parse(readFileSync(path.join(fresh.data, "admin.json"), "utf8")).rooms?.length === 1);
    check("and the replaced settings are kept beside them", readdirSync(fresh.data).some((n) => n.startsWith("admin.json.before-restore-")));

    // A running server blocks a restore.
    writeFileSync(path.join(fresh.data, "server.pid"), `${process.pid}\n`);
    expectProblem("a running server blocks a restore", () => restore(archive, fresh), "running");

    // Pruning keeps the newest N.
    mkdirSync(out, { recursive: true });
    for (const n of ["20200101-000000", "20200102-000000", "20200103-000000"]) writeFileSync(path.join(out, `lanchat-backup-${n}.tar.gz`), "x");
    quiet(() => prune(out, 2));
    check("--keep removes the oldest and nothing else", readdirSync(out).filter((n) => STAMP.test(n)).length === 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  const failed = results.filter((ok) => !ok).length;
  console.log(failed === 0 ? `All ${results.length} checks passed.` : `${failed} of ${results.length} checks FAILED.`);
  return failed === 0 ? 0 : 1;
}

// ---- main -----------------------------------------------------------------------------------

try {
  const [command, ...rest] = process.argv.slice(2);
  const opt = options(rest);
  if (command === "create") create(opt);
  else if (command === "verify") verify(opt._[0]);
  else if (command === "restore") restore(opt._[0], opt);
  else if (command === "selftest") process.exitCode = selftest();
  else {
    console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(0, 16).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
    process.exitCode = command ? 1 : 0;
  }
} catch (error) {
  if (!(error instanceof Problem)) throw error;
  console.error(`backup: ${error.message}`);
  process.exitCode = 1;
}
