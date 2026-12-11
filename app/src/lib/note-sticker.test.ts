import { describe, expect, it } from "vitest";
import { NOTE_TEXT_MAX, layoutNote, makeNoteData, type Measure, type NoteCanvas } from "./note-sticker.ts";
import { STICKER_DATA_MAX, parseSticker } from "./wire.ts";

// Bold system text is about 0.6 of its size per character.
const measure: Measure = (text, size) => [...text].length * size * 0.6;

function fakeCanvas(result: (side: number) => string) {
  const written: string[] = [];
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      font: "10px x",
      measureText(text: string) {
        return { width: measure(text, Number(/(\d+)px/.exec(this.font)![1])) };
      },
      fillText: (text: string) => written.push(text),
      scale: () => {},
      save: () => {},
      restore: () => {},
      fill: () => {},
      stroke: () => {},
    }),
    toDataURL: () => result(canvas.width),
  };
  return { written, options: { canvas: () => canvas as unknown as NoteCanvas, path: () => ({}) as Path2D } };
}

describe("write your own note", () => {
  it("draws short words large and longer ones smaller, on more lines", () => {
    expect(layoutNote("Hi", measure)).toEqual({ lines: ["Hi"], size: 56 });
    const long = layoutNote("The standup moved to half past ten", measure)!;
    expect(long.lines.length).toBeGreaterThan(1);
    expect(long.size).toBeLessThan(40);
  });

  it("fits every line and the whole block inside the bubble, up to the limit", () => {
    for (const text of ["x".repeat(NOTE_TEXT_MAX), "wwwwwwww ".repeat(4).trim(), "a ".repeat(20).trim()]) {
      const layout = layoutNote(text, measure)!;
      expect(layout, text).not.toBeNull();
      expect(layout.lines.every((line) => measure(line, layout.size) <= 204)).toBe(true);
      expect(layout.lines.length * layout.size * 1.15).toBeLessThanOrEqual(124);
      expect(layout.lines.join("").replaceAll(" ", "")).toBe(text.replaceAll(" ", ""));
    }
  });

  it("refuses an empty note and one over the limit", () => {
    expect(layoutNote("   ", measure)).toBeNull();
    expect(layoutNote("x".repeat(NOTE_TEXT_MAX + 1), measure)).toBeNull();
    const c = fakeCanvas(() => "data:image/webp;base64,AAAA");
    expect(() => makeNoteData("  ", "#fff", c.options)).toThrow("40 characters");
  });

  it("makes an image another device will accept, shrinking if it must", () => {
    const big = `data:image/png;base64,${"A".repeat(STICKER_DATA_MAX)}`;
    const c = fakeCanvas((side) => (side > 192 ? big : "data:image/webp;base64,AAAA"));
    const data = makeNoteData("Lunch at 1?", "#ffe066", c.options);
    expect(parseSticker({ pack: "custom", id: "n1", data })).not.toBeNull();
    expect(c.written.join(" ")).toContain("Lunch");
    expect(() => makeNoteData("hi", "#fff", fakeCanvas(() => big).options)).toThrow("too detailed");
  });
});
