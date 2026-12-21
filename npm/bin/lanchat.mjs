#!/usr/bin/env node
// The `lanchat` command. What it should do is decided in cli.mjs; this file only does it.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { plan } from "./cli.mjs";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { version } = JSON.parse(readFileSync(path.join(pkgRoot, "package.json"), "utf8"));

const result = plan(process.argv.slice(2), process.env, {
  pkgRoot,
  version,
  nodeVersion: process.versions.node,
  execPath: process.execPath,
});

if (result.kind === "text") {
  process.stdout.write(result.text);
  process.exit(0);
}
if (result.kind === "error") {
  console.error(`lanchat: ${result.message}`);
  process.exit(result.code);
}

for (const tool of result.needs) {
  const found = spawnSync(tool, tool === "bash" ? ["-c", "true"] : ["--version"], { stdio: "ignore" });
  if (found.error) {
    console.error(`lanchat: "${tool}" is needed (for the certificate and the service) and was not found on this computer.`);
    process.exit(1);
  }
}
// Keys live here: only this person may look.
for (const folder of result.folders) mkdirSync(folder, { recursive: true, mode: 0o700 });
if (result.note) console.log(result.note);

const child = spawn(result.command, result.args, { cwd: result.cwd, env: result.env, stdio: "inherit" });
// Ctrl+C reaches the child too (same terminal group); a plain `kill` of this command is passed on.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
child.on("error", (error) => {
  console.error(`lanchat: could not start (${error.message})`);
  process.exit(1);
});
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
