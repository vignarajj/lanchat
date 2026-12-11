// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { codeBlocks, codeText, highlightBlock } from "./code-blocks.ts";

function clipboard(writeText: (text: string) => Promise<void>): void {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
}

function show(html: string): HTMLElement {
  const node = document.createElement("div");
  codeBlocks(node, { html });
  return node;
}

const press = (node: Element, action: string) => node.querySelector<HTMLButtonElement>(`[data-code=${action}]`)!.click();

describe("code blocks", () => {
  afterEach(() => vi.useRealTimers());

  it("reads the editor's line breaks as lines", () => {
    const pre = document.createElement("pre");
    pre.innerHTML = "one<br>two<div>three</div><div><br></div>four";
    expect(codeText(pre)).toBe("one\ntwo\nthree\n\nfour");
  });

  it("gives each block a bar and leaves other messages alone", () => {
    const node = show("<div>hi</div><pre>a</pre><blockquote><pre>b</pre></blockquote>");
    expect(node.querySelectorAll(".code-block > .code-bar + pre")).toHaveLength(2);
    expect(show("<b>hi</b>").innerHTML).toBe("<b>hi</b>");
  });

  it("copies exactly the code", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(async () => {});
    clipboard(writeText);
    const node = show("<pre>git status<br>git diff</pre>");
    press(node, "copy");
    await vi.advanceTimersByTimeAsync(0);
    expect(writeText).toHaveBeenCalledWith("git status\ngit diff");
    expect(node.querySelector("[data-code=copy]")!.textContent).toBe("Copied");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(node.querySelector("[data-code=copy]")!.textContent).toBe("Copy");
  });

  it("says so when copying is refused", async () => {
    vi.useFakeTimers();
    clipboard(async () => {
      throw new Error("denied");
    });
    const node = show("<pre>x</pre>");
    press(node, "copy");
    await vi.advanceTimersByTimeAsync(0);
    expect(node.querySelector("[data-code=copy]")!.textContent).toBe("Can’t copy");
  });

  it("highlights a known language without changing the words", async () => {
    const pre = document.createElement("pre");
    pre.dataset["lang"] = "js";
    pre.innerHTML = "const a = 1;<br>// two";
    await highlightBlock(pre);
    expect(pre.querySelector(".tok-keyword")!.textContent).toBe("const");
    expect(codeText(pre)).toBe("const a = 1;\n// two");
  });

  it("leaves a block with formatting in it alone", async () => {
    const pre = document.createElement("pre");
    pre.dataset["lang"] = "js";
    pre.innerHTML = "<b>const</b> a";
    await highlightBlock(pre);
    expect(pre.innerHTML).toBe("<b>const</b> a");
  });

  it("offers Explain only when there is a model to ask", () => {
    const node = document.createElement("div");
    const explain = vi.fn();
    const action = codeBlocks(node, { html: "<pre>boom</pre>" });
    expect(node.querySelector("[data-code=explain]")).toBeNull();
    action.update({ html: "<pre>boom</pre>", explain });
    press(node, "explain");
    expect(explain).toHaveBeenCalledWith("boom");
  });

  it("switches between wrapping and scrolling", () => {
    const node = show("<pre>x</pre>");
    const pre = node.querySelector("pre")!;
    press(node, "wrap");
    expect(pre.classList.contains("code-nowrap")).toBe(true);
    press(node, "wrap");
    expect(pre.classList.contains("code-nowrap")).toBe(false);
  });

  it("shows new content when the message changes", () => {
    const node = document.createElement("div");
    const action = codeBlocks(node, { html: "<pre>a</pre>" });
    action.update({ html: "<pre>b</pre>" });
    expect(node.querySelectorAll(".code-block")).toHaveLength(1);
    expect(node.querySelector("pre")!.textContent).toBe("b");
  });
});
