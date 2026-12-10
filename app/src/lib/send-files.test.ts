import { describe, expect, it } from "vitest";
import { addFiles, carriesFiles, filesFrom, sendLabel } from "./send-files.ts";
import { MAX_BATCH_FILES } from "./wire.ts";

const file = (name: string, size = 1, lastModified = 1) => ({ name, size, lastModified });

describe("choosing files to send", () => {
  it("skips repeats and stops at what one batch holds", () => {
    expect(addFiles([file("a")], [file("a"), file("a", 2), file("b")]).map((f) => `${f.name}:${f.size}`)).toEqual([
      "a:1", "a:2", "b:1",
    ]);
    const many = Array.from({ length: MAX_BATCH_FILES + 5 }, (_, i) => file(`f${i}`));
    expect(addFiles([], many)).toHaveLength(MAX_BATCH_FILES);
  });

  it("says what the button will do", () => {
    expect(sendLabel(0, ["Bala"])).toBe("Send files");
    expect(sendLabel(1, [])).toBe("Send 1 file");
    expect(sendLabel(3, ["Bala"])).toBe("Send 3 files to Bala");
    expect(sendLabel(3, ["Bala", "Chitra"])).toBe("Send 3 files to 2 people");
  });

  it("reads files from a drop and leaves folders out", () => {
    const real = { name: "a.txt" } as File;
    const data = {
      types: ["Files"],
      items: [
        { kind: "string" },
        { kind: "file", webkitGetAsEntry: () => ({ isDirectory: true }), getAsFile: () => real },
        { kind: "file", webkitGetAsEntry: () => ({ isDirectory: false }), getAsFile: () => real },
      ],
    } as unknown as DataTransfer;
    expect(carriesFiles(data)).toBe(true);
    expect(filesFrom(data)).toEqual([real]);
    expect(carriesFiles({ types: ["text/plain"] } as unknown as DataTransfer)).toBe(false);
    expect(filesFrom(null)).toEqual([]);
  });
});
