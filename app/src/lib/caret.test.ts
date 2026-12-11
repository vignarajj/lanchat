// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { caretIn } from "./caret.ts";

function box(text: string): HTMLElement {
  const node = document.createElement("div");
  node.textContent = text;
  document.body.append(node);
  return node;
}

describe("the message box cursor", () => {
  it("goes back to where it was", () => {
    const editor = box("hello there");
    const saved = document.createRange();
    saved.setStart(editor.firstChild!, 5);
    saved.collapse(true);
    const at = caretIn(editor, saved);
    expect([at.startContainer, at.startOffset]).toEqual([editor.firstChild, 5]);
    expect(at).not.toBe(saved);
  });

  it("goes to the end when it was never in the box, or its text is gone", () => {
    const editor = box("hello");
    const elsewhere = document.createRange();
    elsewhere.selectNodeContents(box("other"));
    for (const saved of [null, elsewhere]) {
      const at = caretIn(editor, saved);
      expect([at.startContainer, at.startOffset, at.collapsed]).toEqual([editor, 1, true]);
    }
  });
});
