import { describe, expect, it } from "vitest";
import { PIECE_CHARS, PieceAssembler, pieceFrames, splitText } from "./pieces.ts";
import { MAX_MESSAGE_BYTES } from "./wire.ts";

interface F { id: string; text: string; part?: { i: number; n: number }; rich?: string }

describe("splitText", () => {
  it("leaves short text whole and joins back exactly when split", () => {
    expect(splitText("hi")).toEqual(["hi"]);
    const text = "abc😀é\n".repeat(20_000);
    const parts = splitText(text);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= PIECE_CHARS)).toBe(true);
    expect(parts.join("")).toBe(text);
  });

  it("never cuts a character in half", () => {
    const text = "a".repeat(PIECE_CHARS - 1) + "😀" + "b".repeat(50);
    const parts = splitText(text);
    expect(parts.join("")).toBe(text);
    // No piece starts or ends with half of a pair.
    for (const p of parts) expect(/^[\udc00-\udfff]|[\ud800-\udbff]$/.test(p)).toBe(false);
  });
});

describe("PieceAssembler", () => {
  const base = (text: string): F => ({ id: "m1", text, rich: "<b>x</b>" });
  const framesOf = (text: string) => pieceFrames(base(text), ({ rich: _r, ...rest }) => rest);

  it("passes a whole frame straight through", () => {
    const a = new PieceAssembler<F>();
    const frame = { id: "m", text: "short" };
    expect(a.add("p", frame)).toBe(frame);
  });

  it("puts pieces back together in any order, with the first one's extras, once", () => {
    const text = "x".repeat(PIECE_CHARS * 3 + 5);
    const frames = framesOf(text);
    expect(frames.length).toBe(4);
    expect(frames[0]!.rich).toBe("<b>x</b>");
    expect(frames[1]!.rich).toBeUndefined();
    const a = new PieceAssembler<F>();
    const order = [2, 0, 3, 1];
    let whole: F | null = null;
    for (const i of order) whole = a.add("p", frames[i]!);
    expect(whole).not.toBeNull();
    expect(whole!.text).toBe(text);
    expect(whole!.rich).toBe("<b>x</b>");
    expect(whole!.part).toBeUndefined();
    // The same pieces again start over rather than completing twice.
    expect(a.add("p", frames[0]!)).toBeNull();
  });

  it("ignores a repeated piece, a mismatched count and a piece past the end", () => {
    const frames = framesOf("y".repeat(PIECE_CHARS * 2 + 1));
    const a = new PieceAssembler<F>();
    expect(a.add("p", frames[0]!)).toBeNull();
    expect(a.add("p", frames[0]!)).toBeNull();
    expect(a.add("p", { ...frames[1]!, part: { i: 1, n: 9 } })).toBeNull();
    expect(a.add("p", { ...frames[1]!, part: { i: 7, n: 3 } })).toBeNull();
    expect(a.add("p", frames[1]!)).toBeNull();
    expect(a.add("p", frames[2]!)?.text.length).toBe(PIECE_CHARS * 2 + 1);
  });

  it("keeps different senders apart and limits how many are open at once", () => {
    const a = new PieceAssembler<F>();
    const first = (id: string) => ({ id, text: "z".repeat(10), part: { i: 0, n: 2 } });
    for (let i = 0; i < 8; i++) expect(a.add("p", first(`m${i}`))).toBeNull();
    // A ninth waits for none of them: it is dropped, and so is its second piece.
    expect(a.add("p", first("m8"))).toBeNull();
    expect(a.add("p", { id: "m8", text: "z", part: { i: 1, n: 2 } })).toBeNull();
    // Someone else's are not affected.
    expect(a.add("q", first("m0"))).toBeNull();
    expect(a.add("q", { id: "m0", text: "!", part: { i: 1, n: 2 } })?.text).toBe("z".repeat(10) + "!");
  });

  it("forgets a message that never finished, and refuses one that grows past the cap", () => {
    let now = 0;
    const a = new PieceAssembler<F>(() => now);
    expect(a.add("p", { id: "old", text: "a", part: { i: 0, n: 2 } })).toBeNull();
    now = 200_000;
    expect(a.add("p", { id: "old", text: "b", part: { i: 1, n: 2 } })).toBeNull(); // started over, not completed

    const b = new PieceAssembler<F>();
    const big = "q".repeat(30 * 1024);
    let result: F | null = null;
    const n = Math.ceil(MAX_MESSAGE_BYTES / big.length) + 2;
    for (let i = 0; i < n; i++) result = b.add("p", { id: "huge", text: big, part: { i, n } });
    expect(result).toBeNull();
  });

  it("holds a few messages per connection, however many senders its pieces claim to be from", () => {
    const a = new PieceAssembler<F>();
    const pieces = (id: string) => ({ ...framesOf("x".repeat(PIECE_CHARS * 2))[0]!, id });
    // One connection claiming a hundred different authors, one unfinished message each.
    for (let i = 0; i < 100; i++) a.add(`conn|author-${i}`, pieces(`m${i}`), "conn");
    // Only eight were taken; a ninth, even from a new "author", is turned away.
    expect(a.add("conn|someone-new", pieces("late"), "conn")).toBeNull();
    const finish = framesOf("x".repeat(PIECE_CHARS * 2))[1]!;
    // A different connection is not held back by it.
    a.add("other|a", pieces("o1"), "other");
    expect(a.add("other|a", { ...finish, id: "o1" }, "other")).not.toBeNull();
    // The first eight still complete.
    expect(a.add("conn|author-0", { ...finish, id: "m0" }, "conn")).not.toBeNull();
    // ...and none of the rejected ones was kept.
    expect(a.add("conn|author-50", { ...finish, id: "m50" }, "conn")).toBeNull();
  });

  it("stops holding messages when too many are open overall", () => {
    const a = new PieceAssembler<F>();
    const first = framesOf("x".repeat(PIECE_CHARS * 2))[0]!;
    let kept = 0;
    for (let i = 0; i < 100; i++) {
      a.add(`c${i}|a`, { ...first, id: `m${i}` }, `c${i}`);
      kept++;
    }
    const finish = framesOf("x".repeat(PIECE_CHARS * 2))[1]!;
    let completed = 0;
    for (let i = 0; i < kept; i++) if (a.add(`c${i}|a`, { ...finish, id: `m${i}` }, `c${i}`)) completed++;
    expect(completed).toBe(64);
  });
});

