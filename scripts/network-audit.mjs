// Scan the built bundle for external runtime references.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "app", "dist");
const files = [];
function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full);
    else if (!full.endsWith(".map")) files.push(full);
  }
}
walk(dist);

const urlPattern = /https?:\/\/[^\s"'`)<>]+/g;
const allowed = [
  /^http:\/\/www\.w3\.org\//, // XML/SVG namespaces, not fetched
  /^http:\/\/localhost(?::\d+)?/, // dynamic signaling default is same-origin host
  /^https:\/\/localhost(?::\d+)?/,
  /^https:\/\/svelte\.dev\/e\//, // Svelte error documentation strings, not requests
];
const matches = [];
for (const file of files) {
  const text = readFileSync(file, "utf8");
  for (const match of text.matchAll(urlPattern)) {
    const url = match[0];
    if (allowed.some((re) => re.test(url))) continue;
    matches.push({ file: path.relative(dist, file), url });
  }
}
const result = {
  kind: "phase6-network-audit",
  date: new Date().toISOString(),
  filesScanned: files.length,
  externalReferences: matches,
  result: matches.length === 0 ? "PASS" : "REVIEW",
};
writeFileSync(path.join(root, "results", "phase6-network-audit.json"), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));