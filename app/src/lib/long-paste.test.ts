import { describe, expect, it } from "vitest";
import { isLongPaste, LONG_PASTE_BYTES, LONG_PASTE_LINES, pasteFile } from "./long-paste.ts";

describe("long paste", () => {
  it("offers a file past 4 KiB or 60 lines", () => {
    expect(isLongPaste("x".repeat(LONG_PASTE_BYTES))).toBe(false);
    expect(isLongPaste("x".repeat(LONG_PASTE_BYTES + 1))).toBe(true);
    expect(isLongPaste("é".repeat(LONG_PASTE_BYTES / 2 + 1))).toBe(true);
    expect(isLongPaste("a\n".repeat(LONG_PASTE_LINES))).toBe(false);
    expect(isLongPaste("a\n".repeat(LONG_PASTE_LINES + 1))).toBe(true);
  });

  it("names the file by when and what", async () => {
    const at = new Date(2026, 0, 5, 9, 7, 3);
    expect(pasteFile("hello", at).name).toBe("pasted-2026-01-05-090703.txt");
    expect(pasteFile('{"a":1}', at).name).toBe("pasted-2026-01-05-090703.json");
    expect(pasteFile("[INFO] started", at).name).toMatch(/\.txt$/);
    expect(pasteFile("diff --git a/x b/x", at).name).toMatch(/\.diff$/);
    expect(pasteFile("--- a/x\n+++ b/x\n", at).type).toBe("text/x-diff");
    expect(await pasteFile("one\ntwo", at).text()).toBe("one\ntwo");
  });
});
