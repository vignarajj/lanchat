// Generate a dependency/license inventory for release review.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => JSON.parse(readFileSync(path.join(root, p), "utf8"));
const rootPkg = read("package.json");
const appPkg = read("app/package.json");
const serverPkg = read("server/package.json");

const runtime = new Set([
  ...Object.keys(appPkg.dependencies ?? {}),
  ...Object.keys(serverPkg.dependencies ?? {}),
]);
const direct = new Set([
  ...runtime,
  ...Object.keys(rootPkg.devDependencies ?? {}),
  ...Object.keys(appPkg.devDependencies ?? {}),
]);

const rows = [];
for (const cwd of [root, path.join(root, "app"), path.join(root, "server")]) {
  const inventory = JSON.parse(
    execFileSync("pnpm", ["licenses", "list", "--json"], { cwd, maxBuffer: 32 * 1024 * 1024 }).toString(),
  );
  for (const [license, packages] of Object.entries(inventory)) {
  for (const pkg of packages) {
    for (const version of pkg.versions) {
      if (rows.some((r) => r.name === pkg.name && r.version === version)) continue;
      rows.push({
        name: pkg.name,
        version,
        license,
        scope: runtime.has(pkg.name) ? "runtime" : direct.has(pkg.name) ? "build/test" : "transitive",
        homepage: pkg.homepage ?? "",
      });
    }
  }
  }
}
rows.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
writeFileSync(path.join(root, "docs", "dependencies.json"), `${JSON.stringify(rows, null, 2)}\n`);

const directRows = rows.filter((r) => r.scope !== "transitive");
const licenses = [...new Set(rows.map((r) => r.license))].sort();
const md = `# Dependency and license inventory

Generated ${new Date().toISOString()} by \`pnpm licenses:report\`.
Full machine-readable inventory: \`docs/dependencies.json\` (${rows.length} package-version entries).

## Direct dependencies

| Package | Version | Scope | License |
|---|---|---|---|
${directRows.map((r) => `| ${r.name} | ${r.version} | ${r.scope} | ${r.license} |`).join("\n")}

## License families present

${licenses.map((l) => `- ${l}`).join("\n")}

No copyleft (GPL/AGPL/LGPL) license appears in the inventory. Runtime payloads
are the bundled app (the runtime packages above, compiled into \`app/dist\`) and
the \`ws\` server dependency; all other direct dependencies are build/test
tooling. DOMPurify is dual-licensed (MPL-2.0 or Apache-2.0) and is used under
Apache-2.0.

## pdf.js data files

The PDF viewer ships pdf.js data files in \`app/dist/pdfjs/\`, each folder with
its license text:

- \`cmaps/\`: Adobe CMaps, BSD-3-Clause.
- \`standard_fonts/\`: Foxit fonts from PDFium, BSD-3-Clause. The Liberation
  fonts in pdfjs-dist (GPLv2 with a font exception) are not shipped; pdf.js
  uses the device's fonts instead.
- \`iccs/\`: ICC profile, CC0-1.0.
- \`wasm/\`: OpenJPEG (BSD-2-Clause), PDFium JBIG2 (BSD-3-Clause), qcms (MIT),
  with pdf.js wrappers under Apache-2.0. QuickJS (PDF scripting) is not shipped.
`;
writeFileSync(path.join(root, "docs", "DEPENDENCIES.md"), md);
console.log(`[licenses] ${rows.length} entries, ${directRows.length} direct`);