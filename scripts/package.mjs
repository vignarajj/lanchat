// Build a versioned, offline-installable release bundle.
// Usage: node scripts/package.mjs
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { thirdPartyNotices } from "./notices.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const version = JSON.parse(readFileSync(path.join(root, "app", "package.json"), "utf8")).version;
const protocol = Number(/PROTOCOL_VERSION\s*=\s*(\d+)/.exec(readFileSync(path.join(root, "server", "src", "protocol.ts"), "utf8"))?.[1]);
if (!protocol) throw new Error("could not read PROTOCOL_VERSION");
const sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root }).toString().trim();
const releaseRoot = path.join(root, "release");
const bundle = path.join(releaseRoot, `lanchat-${version}`);

rmSync(bundle, { recursive: true, force: true });
mkdirSync(bundle, { recursive: true });
execFileSync("pnpm", ["--filter", "@lanchat/app", "build"], { cwd: root, stdio: "inherit" });
execFileSync(
  "pnpm",
  [
    "exec",
    "esbuild",
    "server/serve.ts",
    "--bundle",
    "--platform=node",
    "--format=esm",
    "--target=node26",
    "--external:ws",
    `--outfile=${path.join(bundle, "server.mjs")}`,
  ],
  { cwd: root, stdio: "inherit" },
);

for (const entry of [
  "app/dist",
  "app/package.json",
  "scripts/gen-certs.sh",
  "scripts/check-hostname.mjs",
  "scripts/backup.mjs",
  "scripts/run-server.sh",
  "scripts/service.sh",
  "scripts/verify-bundle.mjs",
  "docs",
  "results",
  "README.md",
  "RELEASE_NOTES.md",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "LICENSE",
]) {
  cpSync(path.join(root, entry), path.join(bundle, entry), { recursive: true });
}
const serverPkg = JSON.parse(readFileSync(path.join(root, "server", "package.json"), "utf8"));
const bundlePkg = {
  name: "lanchat-bundle",
  version,
  private: true,
  type: "module",
  scripts: { start: "node server.mjs" },
  dependencies: { ws: serverPkg.dependencies.ws },
};
writeFileSync(path.join(bundle, "package.json"), `${JSON.stringify(bundlePkg, null, 2)}\n`);
writeFileSync(path.join(bundle, "THIRD_PARTY_NOTICES.txt"), thirdPartyNotices(root));
mkdirSync(path.join(bundle, "node_modules"), { recursive: true });
cpSync(path.join(root, "server", "node_modules", "ws"), path.join(bundle, "node_modules", "ws"), {
  recursive: true,
  dereference: true,
});
writeFileSync(
  path.join(bundle, "BUILD.json"),
  `${JSON.stringify({ version, gitSha: sha, protocol, builtAt: new Date().toISOString() }, null, 2)}\n`,
);
execFileSync("tar", ["-czf", `${bundle}.tar.gz`, "-C", releaseRoot, path.basename(bundle)]);
// For `shasum -a 256 -c SHA256SUMS` beside the download.
const digest = createHash("sha256").update(readFileSync(`${bundle}.tar.gz`)).digest("hex");
writeFileSync(path.join(releaseRoot, "SHA256SUMS"), `${digest}  ${path.basename(bundle)}.tar.gz\n`);
console.log(`[package] ${bundle}.tar.gz (sha256 ${digest})`);
