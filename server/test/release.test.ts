// A release names its version in the same way everywhere, and RELEASE_NOTES.md says what changed in it.

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../..");
const text = (file: string): string => readFileSync(path.join(root, file), "utf8");
const version: string = JSON.parse(text("package.json")).version;
const escaped = version.replaceAll(".", "\\.");

describe("the version", () => {
  it("is the same in every package and in the server's default", () => {
    expect(JSON.parse(text("app/package.json")).version).toBe(version);
    expect(JSON.parse(text("server/package.json")).version).toBe(version);
    expect(text("server/serve.ts")).toContain(`?? "${version}"`);
  });

  it("has its own section in RELEASE_NOTES.md and a row in the table at the top", () => {
    const notes = text("RELEASE_NOTES.md");
    expect(notes).toMatch(new RegExp(`^## ${escaped}$`, "m"));
    expect(notes).toContain(`| [${version}](#${version.replaceAll(".", "")}) |`);
  });

  it("is the newest section, or comes right after the one for work not yet released", () => {
    const headings = [...text("RELEASE_NOTES.md").matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    const first = headings[0] === "Not yet released" ? headings[1] : headings[0];
    expect(first).toBe(version);
  });
});
