// Markdown files render as sanitized HTML. marked turns the text into HTML,
// then DOMPurify keeps only plain document markup. Nothing in the result can
// run script, submit a form or load anything from another site: images must
// be inline data: images, links open in a new tab without a referrer, and
// id/name values are prefixed so they cannot clash with the app's own.

import { Marked, type Tokens } from "marked";
import DOMPurify, { type WindowLike } from "dompurify";

const INLINE_IMAGE = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

const FORBID_TAGS = [
  "style", "link", "meta", "base", "form", "input", "button", "textarea", "select", "option",
  "iframe", "frame", "frameset", "object", "embed", "video", "audio", "source", "track",
  "picture", "canvas", "dialog", "template", "svg", "math",
];
const FORBID_ATTR = ["style", "srcset", "sizes", "formaction", "action", "background", "poster", "ping"];

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const marked = new Marked({ gfm: true, breaks: false, async: false });
marked.use({
  renderer: {
    // Remote images would contact another site, so they show as text.
    image({ href, title, text }: Tokens.Image): string {
      if (INLINE_IMAGE.test(href)) {
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
        return `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}"${titleAttr}>`;
      }
      return `<span class="md-image">[image${text ? `: ${escapeHtml(text)}` : ""}]</span>`;
    },
    // Form inputs are stripped, so task-list boxes are drawn as text.
    checkbox({ checked }: Tokens.Checkbox): string {
      return `<span class="md-task">${checked ? "☑" : "☐"}</span> `;
    },
  },
});

const purifiers = new WeakMap<object, ReturnType<typeof DOMPurify>>();

function purifierFor(win: WindowLike): ReturnType<typeof DOMPurify> {
  let purify = purifiers.get(win);
  if (purify) return purify;
  purify = DOMPurify(win);
  purify.addHook("afterSanitizeAttributes", (node) => {
    const element = node as Element;
    if (element.tagName === "A" && element.hasAttribute("href")) {
      element.setAttribute("target", "_blank");
      element.setAttribute("rel", "noopener noreferrer nofollow");
    }
    if (element.tagName === "IMG") {
      const src = element.getAttribute("src") ?? "";
      if (!INLINE_IMAGE.test(src)) element.removeAttribute("src");
    }
  });
  purifiers.set(win, purify);
  return purify;
}

/**
 * Markdown source to safe HTML. `win` is the window DOMPurify works in;
 * tests pass a jsdom window, the app uses the page's own.
 */
export function renderMarkdown(source: string, win: WindowLike = window as unknown as WindowLike): string {
  const html = marked.parse(source, { async: false });
  return purifierFor(win).sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS,
    FORBID_ATTR,
    ALLOW_DATA_ATTR: false,
    SANITIZE_NAMED_PROPS: true,
  });
}
