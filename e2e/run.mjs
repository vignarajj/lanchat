// Runs the browser checks one after another, each in its own process.
//   pnpm e2e                  every check
//   pnpm e2e group restart    only the checks whose file name contains one of these words
// Needs the built app (pnpm --filter @lanchat/app build), certificates (pnpm gen:certs) and a Chrome.
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const TIMEOUT_MS = Number(process.env.E2E_TIMEOUT_MS ?? 300_000);

if (!existsSync(path.join(root, "app/dist/index.html"))) {
  console.error("The app is not built. Run: pnpm --filter @lanchat/app build");
  process.exit(2);
}
if (!existsSync(path.join(root, "certs/cert.pem"))) {
  console.error("There is no certificate. Run: pnpm gen:certs");
  process.exit(2);
}

const wanted = process.argv.slice(2);
const files = readdirSync(path.join(here, "tests"))
  .filter((f) => f.endsWith(".e2e.mjs"))
  .filter((f) => wanted.length === 0 || wanted.some((w) => f.includes(w)))
  .sort();
if (files.length === 0) {
  console.error("No check matches.");
  process.exit(2);
}

function runOne(file) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn("node", [path.join(here, "tests", file)], { cwd: root, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    const timer = setTimeout(() => {
      output += `\nFAIL no result after ${TIMEOUT_MS / 1000} s; stopped\n`;
      child.kill("SIGKILL");
    }, TIMEOUT_MS);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ file, ok: code === 0, output, seconds: Math.round((Date.now() - started) / 1000) });
    });
  });
}

const results = [];
for (const file of files) {
  if (process.stdout.isTTY) process.stdout.write(`… ${file}\r\x1b[K`);
  const result = await runOne(file);
  results.push(result);
  console.log(`${result.ok ? "PASS" : "FAIL"} ${file} (${result.seconds} s)`);
  if (!result.ok || process.env.E2E_VERBOSE) console.log(result.output.trimEnd().replace(/^/gm, "    "));
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} browser checks passed${failed.length ? `; failed: ${failed.map((r) => r.file).join(", ")}` : ""}`);
process.exit(failed.length ? 1 : 0);
