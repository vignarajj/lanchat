import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// /health reports serve.ts's built-in version unless LANCHAT_VERSION is set,
// so it must move with the package versions on every release.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const versionOf = (file: string): string =>
  (JSON.parse(readFileSync(path.join(root, file), "utf8")) as { version: string }).version;

describe("release version", () => {
  it("is the same in every package and in the server default", () => {
    const version = versionOf("package.json");
    expect(versionOf("app/package.json")).toBe(version);
    expect(versionOf("server/package.json")).toBe(version);
    const serve = readFileSync(path.join(root, "server", "serve.ts"), "utf8");
    expect(serve).toContain(`process.env.LANCHAT_VERSION ?? "${version}"`);
  });
});
