// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { renderMarkdown } from "./markdown.ts";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function dom(markdown: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderMarkdown(markdown);
  return host;
}

describe("renderMarkdown", () => {
  it("renders ordinary Markdown", () => {
    const host = dom("# Title\n\nSome **bold** and `code`.\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\nx < y\n```");
    expect(host.querySelector("h1")?.textContent).toBe("Title");
    expect(host.querySelector("strong")?.textContent).toBe("bold");
    expect(host.querySelectorAll("li")).toHaveLength(2);
    expect(host.querySelector("table td")?.textContent).toBe("1");
    expect(host.querySelector("pre code")?.textContent).toBe("x < y\n");
  });

  it("removes scripts, event handlers and javascript: links", () => {
    const host = dom(
      '<script>alert(1)</script>\n\n<img src=x onerror="alert(2)">\n\n[click](javascript:alert(3))\n\n<a href="javascript:alert(4)">x</a>\n\n<p onclick="alert(5)">p</p>',
    );
    const html = host.innerHTML;
    expect(host.querySelector("script")).toBeNull();
    expect(html).not.toMatch(/onerror|onclick|javascript:/i);
  });

  // Chrome reports a policy violation when the page's own parser meets an on*
  // attribute, so the file must be parsed in a frame that is no longer attached.
  it("never hands the file to the page's own parser, and leaves no frame behind", () => {
    const parse = vi.spyOn(window.DOMParser.prototype, "parseFromString");
    const html = renderMarkdown('<img src="x" onerror="alert(1)">');
    expect(parse).not.toHaveBeenCalled();
    expect(html).toBe("<img>");
    expect(document.querySelector("iframe")).toBeNull();
    parse.mockRestore();
  });

  // In WebKit a Trusted Types policy made through a removed frame throws.
  it("makes no Trusted Types policy in that frame", async () => {
    const createPolicy = vi.fn();
    const contentWindow = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow")!;
    const frames = vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockImplementation(function (this: HTMLIFrameElement) {
      return Object.assign(contentWindow.get!.call(this) as Window, { trustedTypes: { createPolicy } });
    });
    vi.resetModules();
    const fresh = await import("./markdown.ts");
    expect(fresh.renderMarkdown("**a**")).toBe("<p><strong>a</strong></p>\n");
    expect(frames).toHaveBeenCalled();
    expect(createPolicy).not.toHaveBeenCalled();
    frames.mockRestore();
  });

  it("drops embedded pages, forms, styles, media and SVG", () => {
    const host = dom(
      '<iframe src="https://example.org"></iframe>\n<form action="/x"><input name="a"><button>go</button></form>\n<style>body{display:none}</style>\n<video src="a.mp4"></video>\n<svg><circle r="1"/></svg>\n<object data="x"></object>\n<p style="background:url(https://example.org/t.png)">styled</p>',
    );
    for (const tag of ["iframe", "form", "input", "button", "style", "video", "svg", "object"]) {
      expect(host.querySelector(tag), tag).toBeNull();
    }
    expect(host.querySelector("p")?.getAttribute("style")).toBeNull();
  });

  it("never loads remote images, but keeps inline data images", () => {
    const host = dom(`![remote](https://example.org/track.png)\n\n![dot](${PNG})\n\n<img src="https://example.org/raw.png" alt="raw">\n\n<img src="/local.png" alt="local">`);
    const images = [...host.querySelectorAll("img")];
    expect(host.textContent).toContain("[image: remote]");
    const dot = images.find((img) => img.getAttribute("alt") === "dot");
    expect(dot?.getAttribute("src")).toBe(PNG);
    for (const img of images.filter((i) => i !== dot)) expect(img.hasAttribute("src")).toBe(false);
    expect(host.innerHTML).not.toContain("example.org");
  });

  it("opens links in a new tab without a referrer", () => {
    const link = dom("[site](https://example.org/page)").querySelector("a");
    expect(link?.getAttribute("href")).toBe("https://example.org/page");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer nofollow");
  });

  it("prefixes id and name values so they cannot clash with the app", () => {
    const host = dom('<a id="emoji-search" name="app">x</a>');
    const anchor = host.querySelector("a");
    expect(anchor?.id).not.toBe("emoji-search");
    expect(anchor?.id.endsWith("emoji-search")).toBe(true);
  });

  it("draws task lists as text boxes", () => {
    const host = dom("- [x] done\n- [ ] todo");
    expect(host.querySelector("input")).toBeNull();
    expect(host.textContent).toContain("☑ done");
    expect(host.textContent).toContain("☐ todo");
  });
});
