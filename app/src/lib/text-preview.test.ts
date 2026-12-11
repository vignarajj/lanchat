import { describe, expect, it } from "vitest";
import { diffLine, looksLikeDiff, readTextPreview, TEXT_PREVIEW_LINES, TEXT_PREVIEW_MAX } from "./text-preview.ts";

describe("text preview", () => {
  it("splits any line ending and drops the last empty line", async () => {
    expect(await readTextPreview(new Blob(["a\r\nb\n\nc\n"]))).toMatchObject({ ok: true, lines: ["a", "b", "", "c"], total: 4 });
    expect(await readTextPreview(new Blob([""]))).toMatchObject({ ok: true, lines: [""] });
  });

  it("shows only so many lines and says how many there are", async () => {
    const shown = await readTextPreview(new Blob(["x\n".repeat(TEXT_PREVIEW_LINES + 3)]));
    expect(shown).toMatchObject({ ok: true, total: TEXT_PREVIEW_LINES + 3 });
    expect(shown.ok && shown.lines).toHaveLength(TEXT_PREVIEW_LINES);
  });

  it("refuses what is too large or not text", async () => {
    expect((await readTextPreview(new Blob(["x".repeat(TEXT_PREVIEW_MAX + 1)]))).ok).toBe(false);
    expect((await readTextPreview(new Blob([new Uint8Array([0x47, 0x00, 0x01])]))).ok).toBe(false);
  });

  it("marks the lines of a diff", () => {
    expect(looksLikeDiff("fix.patch", "")).toBe(true);
    expect(looksLikeDiff("out.txt", "diff --git a/x b/x")).toBe(true);
    expect(looksLikeDiff("out.txt", "- a list")).toBe(false);
    expect(["+a", "-b", "@@ -1 +1 @@", "+++ b/x", " same"].map(diffLine)).toEqual(["add", "del", "hunk", "hunk", ""]);
  });
});
