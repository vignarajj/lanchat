// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { isFormatted, plainText, renderRich } from "./rich.ts";
import { decodeFrame, MAX_RICH_BYTES } from "./wire.ts";

function host(html: string): HTMLElement {
  const element = document.createElement("div");
  element.innerHTML = html;
  return element;
}

describe("formatted messages", () => {
  it("keeps the formatting the editor makes", () => {
    const source = '<div data-align="center"><b>bold</b> <i>it</i> <u>under</u> <strike>gone</strike></div><ol><li>one</li></ol><blockquote>q</blockquote><pre>code</pre><h3>Big</h3>';
    expect(renderRich(source)).toBe(source);
  });

  it("removes everything else", () => {
    const out = host(
      renderRich(
        '<img src=x onerror=alert(1)><script>alert(2)</script><div style="color:red" onclick="x()" class="a" id="b" data-x="1" data-align="justify">hi</div><a href="javascript:alert(3)">j</a><iframe src="https://e.com"></iframe><form><input></form>',
      ),
    );
    expect(out.querySelector("img, script, iframe, form, input")).toBeNull();
    expect(out.querySelector("div")!.attributes).toHaveLength(0);
    expect(out.querySelector("a")!.hasAttribute("href")).toBe(false);
  });

  it("links bare addresses, but not inside code, and shows where links go", () => {
    const out = host(renderRich('<div>see https://a.example/x.</div><pre>https://b.example</pre><div><a href="https://c.example">here</a></div>'));
    expect([...out.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["https://a.example/x", "https://c.example"]);
    for (const link of out.querySelectorAll("a")) expect(link.getAttribute("rel")).toContain("noopener");
    expect(out.querySelectorAll("a")[1]!.getAttribute("title")).toBe("https://c.example");
  });

  it("shows typed backticks as code, outside code and links", () => {
    const out = host(renderRich('<b>run</b> `git log`<pre>`kept`</pre><a href="https://c.example">`x`</a>'));
    expect([...out.querySelectorAll("code")].map((c) => c.textContent)).toEqual(["git log"]);
  });

  it("reads as plain text", () => {
    const element = host('Hello <b>there</b><div><br></div><div>next</div><ul><li>a</li><li>b</li></ul><ol><li>c</li></ol><div><a href="https://e.example/">docs</a></div>');
    expect(plainText(element)).toBe("Hello there\n\nnext\n• a\n• b\n1. c\ndocs (https://e.example/)");
    expect(plainText(host("<div>one</div><div>two<br></div>"))).toBe("one\ntwo");
    expect(plainText(host('<a href="https://e.example/">https://e.example/</a>'))).toBe("https://e.example/");
  });

  it("knows plain writing from formatted", () => {
    expect(isFormatted(host("a<div>b<br></div>"))).toBe(false);
    expect(isFormatted(host("<div><i>a</i></div>"))).toBe(true);
    expect(isFormatted(host('<div data-align="right">a</div>'))).toBe(true);
  });
});

describe("formatting on the wire", () => {
  const frame = { v: 1, kind: "msg", room: "ABC234", sender: "a", id: "m1", ts: 1, conversationId: "dm:a|b", seq: 0, text: "hi" };
  const decoded = (extra: object) => decodeFrame(JSON.stringify({ ...frame, ...extra })) as { text: string; rich?: string } | null;

  it("travels with the message", () => {
    expect(decoded({ rich: "<b>hi</b>" })?.rich).toBe("<b>hi</b>");
  });

  it("is dropped, not the message, when it is too large or not text", () => {
    for (const rich of ["x".repeat(MAX_RICH_BYTES + 1), 7, ""]) {
      expect(decoded({ rich })).toMatchObject({ text: "hi" });
      expect(decoded({ rich })).not.toHaveProperty("rich");
    }
  });
});

