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

type Purifier = ReturnType<typeof DOMPurify>;

const purifiers = new WeakMap<object, Purifier>();
let pagePurifier: Purifier | undefined;

function createPurifier(win: WindowLike): Purifier {
  const purify = DOMPurify(win);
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
  return purify;
}

function windowPurifier(win: WindowLike): Purifier {
  let purify = purifiers.get(win);
  if (purify) return purify;
  purify = createPurifier(win);
  purifiers.set(win, purify);
  return purify;
}

/**
 * The app's purifier works in the window of a removed frame. Chrome checks an
 * on* attribute against the Content-Security-Policy as soon as its parser
 * creates one, even in an inert DOMParser document, so cleaning a hostile
 * file in the page's own window logged violations although nothing could run.
 * A removed frame has no browsing context, so nothing is checked or run there.
 */
function purifierForPage(): Purifier {
  if (pagePurifier) return pagePurifier;
  const frame = document.createElement("iframe");
  frame.hidden = true;
  document.body.append(frame);
  // DOMPurify takes the window's parser when it is created, while attached.
  pagePurifier = createPurifier(frame.contentWindow as unknown as WindowLike);
  frame.remove();
  return pagePurifier;
}

/** The purifier to use: the page's own, or one working in a test's window. */
export function purifierFor(win?: WindowLike): Purifier {
  return win ? windowPurifier(win) : purifierForPage();
}

/**
 * Markdown source to safe HTML. Tests may pass a jsdom window for DOMPurify to
 * work in; the app leaves it out.
 */
export function renderMarkdown(source: string, win?: WindowLike): string {
  const html = marked.parse(source, { async: false });
  return purifierFor(win).sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS,
    FORBID_ATTR,
    ALLOW_DATA_ATTR: false,
    SANITIZE_NAMED_PROPS: true,
    // No Trusted Types: the app's policy does not require them, and in WebKit
    // a policy made through a removed frame throws on first use.
    TRUSTED_TYPES_POLICY: null,
  });
}
