// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { codeHtml, openFence, parseCode } from "./code.ts";

function host(html: string): HTMLElement {
  const element = document.createElement("div");
  element.innerHTML = html;
  return element;
}

describe("typed code", () => {
  it("splits prose, inline code and fenced blocks", () => {
    expect(parseCode("run `pnpm test` then\n```sh\npnpm build\n```\ndone")).toEqual([
      { kind: "text", text: "run " },
      { kind: "inline", text: "pnpm test" },
      { kind: "text", text: " then" },
      { kind: "block", text: "pnpm build", lang: "sh" },
      { kind: "text", text: "done" },
    ]);
    expect(parseCode("```npm i```")).toEqual([{ kind: "block", text: "npm i", lang: "" }]);
  });

  it("leaves ordinary writing alone", () => {
    for (const text of ["hello", "it`s fine", "a ` and\nanother `", "``", "```\nnever closed"]) {
      expect(codeHtml(text)).toBeNull();
    }
  });

  it("keeps every line of a block, the first empty one too", () => {
    const element = host(codeHtml("```\n\n  indented\n\nlast\n```")!);
    expect(element.querySelector("pre")!.textContent).toBe("\n  indented\n\nlast");
  });

  it("never lets the message make a tag", () => {
    const hostile = '<img src=x onerror=alert(1)> `<script>`\n```"><svg onload=x>\n</pre><script>alert(2)</script>\n```';
    const element = host(codeHtml(hostile)!);
    expect(element.querySelector("img, script, svg")).toBeNull();
    for (const node of element.querySelectorAll("*")) expect(["CODE", "PRE", "A"]).toContain(node.tagName);
  });

  it("links addresses in prose, not in code", () => {
    const element = host(codeHtml("see https://a.example and `https://b.example`")!);
    expect([...element.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["https://a.example/"]);
  });

  it("knows when a fence is still open", () => {
    expect(openFence("```")).toBe(true);
    expect(openFence("```js\nconst a = 1;")).toBe(true);
    expect(openFence("```js\nconst a = 1;\n```")).toBe(false);
    expect(openFence("```x```")).toBe(false);
    expect(openFence("plain")).toBe(false);
  });

  it("still finds a fence with a phone keyboard's non-breaking space or Windows line ends", () => {
    const want = [{ kind: "block", text: "pnpm build", lang: "sh" }];
    expect(parseCode("```sh\u00a0\npnpm build\n\u00a0```")).toEqual(want);
    expect(parseCode("```sh\r\npnpm build\r\n```")).toEqual(want);
    expect(parseCode("```npm i```\u00a0")).toEqual([{ kind: "block", text: "npm i", lang: "" }]);
    expect(openFence("```sh\r\npnpm build")).toBe(true);
    expect(openFence("```sh\r\npnpm build\r\n```")).toBe(false);
  });
});
