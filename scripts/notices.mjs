// The licence texts of the libraries shipped inside the app and the server. Their licences ask that
// the text travels with every copy, so scripts/package.mjs puts this file in the release.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// A build tool whose own CSS ends up in the built app.
const ALSO_SHIPPED = ["tailwindcss"];
// Optional native add-ons of pdf.js for Node. The browser build never includes them.
const NOT_SHIPPED = /^@napi-rs\//;
const LICENCE_FILE = /^(licen[cs]e|copying|notice)([.-]|$)/i;

export function thirdPartyNotices(root) {
  const found = new Map();
  const list = (folder, args) =>
    Object.entries(JSON.parse(execFileSync("pnpm", ["licenses", "list", "--json", ...args], { cwd: path.join(root, folder), maxBuffer: 32 * 1024 * 1024 }).toString()));
  const add = (entries, wanted) => {
    for (const [licence, packages] of entries) {
      for (const pkg of packages) {
        if (!wanted(pkg.name) || pkg.name.startsWith("@lanchat/") || NOT_SHIPPED.test(pkg.name)) continue;
        pkg.versions.forEach((version, i) => found.set(`${pkg.name} ${version}`, { licence, folder: pkg.paths[i] ?? pkg.paths[0], homepage: pkg.homepage }));
      }
    }
  };
  for (const folder of ["app", "server"]) add(list(folder, ["--prod"]), () => true);
  add(list("app", []), (name) => ALSO_SHIPPED.includes(name));

  const parts = [...found].sort(([a], [b]) => a.localeCompare(b)).map(([name, { licence, folder, homepage }]) => {
    const texts = readdirSync(folder).filter((f) => LICENCE_FILE.test(f)).sort();
    // A few small packages publish no licence file: name the licence and where the project lives.
    const body = texts.map((f) => readFileSync(path.join(folder, f), "utf8").trim()).join("\n\n") || `No licence file in the package. See ${homepage ?? "its page on npm"}.`;
    return `== ${name} (${licence})\n\n${body}`;
  });
  return `LAN Chat includes the libraries below. Each is under its own licence.\n\n${parts.join("\n\n\n")}\n`;
}
