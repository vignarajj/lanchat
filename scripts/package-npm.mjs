// Build the npm package from the release bundle. Usage: pnpm package && node scripts/package-npm.mjs
// Result: release/npm/ (the package folder) and release/<name>-<version>.tgz (what `npm publish` would send).
// Nothing is published here. NPM_NAME changes the package name (for example "@you/lanchat"); the command
// people type is always `lanchat`.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const version = JSON.parse(readFileSync(path.join(root, "app", "package.json"), "utf8")).version;
const bundle = path.join(root, "release", `lanchat-${version}`);
if (!existsSync(path.join(bundle, "server.mjs"))) throw new Error(`no bundle at ${bundle}; run \`pnpm package\` first`);

// npm refuses "lanchat" and "lanchat-server" (too close to the existing "lan-chat" and "lan-chat-server"), so the
// package is lanchat-wifi. Check a new name with its hyphen variants before using it.
const name = process.env.NPM_NAME || "lanchat-wifi";
const out = path.join(root, "release", "npm");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

for (const entry of ["server.mjs", "app/dist", "LICENSE", "THIRD_PARTY_NOTICES.txt"]) {
  cpSync(path.join(bundle, entry), path.join(out, entry), { recursive: true });
}
for (const script of ["gen-certs.sh", "run-server.sh", "service.sh", "backup.mjs", "verify-bundle.mjs"]) {
  mkdirSync(path.join(out, "scripts"), { recursive: true });
  cpSync(path.join(bundle, "scripts", script), path.join(out, "scripts", script));
}
cpSync(path.join(root, "npm", "bin"), path.join(out, "bin"), { recursive: true });
rmSync(path.join(out, "bin", "cli.d.mts"), { force: true });

// The page npm shows: pictures and links in the README are relative to the repository, so point them at the
// tagged files on GitHub, or they break on npmjs.com.
const repo = "https://github.com/vignarajj/lanchat";
const tag = `v${version}`;
const absolute = /^(https?:|mailto:|#|data:)/;
const raw = `https://raw.githubusercontent.com/vignarajj/lanchat/${tag}`;
const destination = (url, image) => {
  if (absolute.test(url)) return url;
  return (image ? raw : repo + "/blob/" + tag) + "/" + url.replace(/^\.\//, "");
};
// Handle images first so a linked image retains both its raw source and its outer link.
const readme = readFileSync(path.join(root, "README.md"), "utf8")
  .replace(/(!\[[^\]]*\]\()([^\s)]+)/g, (_, start, url) => start + destination(url, true))
  .replace(/\]\(([^\s)]+)/g, (_, url) => "](" + destination(url, false))
  .replace(/\b(src|href)="([^"]+)"/g, (_, attr, url) => attr + '="' + destination(url, attr === "src") + '"');
if (/(?:\]\(|(?:src|href)=")(?:\.\/)?(?:docs\/|LICENSE\b)/.test(readme)) {
  throw new Error("The npm README still links to a repository-relative document or image");
}
writeFileSync(path.join(out, "README.md"), readme);

const serverPkg = JSON.parse(readFileSync(path.join(root, "server", "package.json"), "utf8"));
const pkg = {
  name,
  version,
  description: "Private team chat that runs on your own Wi-Fi. A small server and a browser app, no cloud.",
  license: "MIT",
  type: "module",
  bin: { lanchat: "bin/lanchat.mjs" },
  files: ["bin", "app/dist", "scripts", "server.mjs", "README.md", "LICENSE", "THIRD_PARTY_NOTICES.txt"],
  engines: { node: ">=26" },
  os: ["darwin", "linux"],
  dependencies: { ws: serverPkg.dependencies.ws },
  repository: { type: "git", url: `git+${repo}.git` },
  homepage: `${repo}#readme`,
  bugs: { url: `${repo}/issues` },
  keywords: ["chat", "lan", "wifi", "webrtc", "self-hosted", "private", "local-first", "no-cloud", "p2p"],
};
writeFileSync(path.join(out, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);

const tgz = execFileSync("npm", ["pack", "--pack-destination", path.join(root, "release"), "--silent"], { cwd: out })
  .toString()
  .trim()
  .split("\n")
  .pop();
console.log(`[package-npm] ${path.join(root, "release", tgz)}`);
