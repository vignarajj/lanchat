// Scan the built bundle for external runtime references.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "app", "dist");
const files = [];
// pdf.js data under /pdfjs/ (CMaps, fonts, ICC profiles, wasm, license
// texts) is read as bytes and never run, so only its JS fallbacks are
// scanned. Font name tables and licenses carry vendor URLs as plain text.
function isPdfjsData(full) {
  const rel = path.relative(dist, full).split(path.sep);
  return rel[0] === "pdfjs" && !/\.m?js$/.test(full);
}
function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full);
    else if (!full.endsWith(".map") && !isPdfjsData(full)) files.push(full);
  }
}
walk(dist);

const urlPattern = /https?:\/\/[^\s"'`)<>]+/g;
const allowed = [
  /^http:\/\/www\.w3\.org\//, // XML/SVG namespaces, not fetched
  /^http:\/\/localhost(?::\d+)?/, // dynamic signaling default is same-origin host
  /^https:\/\/localhost(?::\d+)?/,
  /^https:\/\/svelte\.dev\/e\//, // Svelte error documentation strings, not requests
  /^http:\/\/(?:www\.xfa\.org\/schema|ns\.adobe\.com)\//, // pdf.js XFA/XMP XML namespaces, not fetched
  /^https?:\/\/www\.apache\.org\/licenses\//, // pdf.js license comment
  // A bare scheme before a variable, put in front of link text: pdf.js for
  // "www." links, and Add link for an address typed without one. Not fetched.
  /^https?:\/\/\$\{[A-Za-z_$][\w$]*\}$/,
  /^http:\/\/example\.com$/, // pdf.js dummy base for URL parsing
  /^https:\/\/foo\.bar$/, // pdf.js dummy base for URL parsing
  /^https:\/\/github\.com\/markedjs\/marked\.$/, // marked error message text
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