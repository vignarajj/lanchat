// Formatting in messages. A formatted message carries its plain text as
// usual, plus `rich`: a small subset of HTML. The subset is enforced here,
// every time before anything is put on screen, whoever sent it.

import type { WindowLike } from "dompurify";
import { INLINE_CODE } from "./code.ts";
import { linkify } from "./links.ts";
import { purifierFor } from "./markdown.ts";

const TAGS = [
  "b", "strong", "i", "em", "u", "s", "strike", "del", "br", "div", "p",
  "ul", "ol", "li", "blockquote", "pre", "code", "h3", "a",
];
const BLOCKS = new Set(["DIV", "P", "UL", "OL", "LI", "BLOCKQUOTE", "PRE", "H3"]);
const ALIGNMENTS = new Set(["center", "right"]);

/** Safe HTML for a message. Links are given to web addresses and mail only. */
export function renderRich(source: string, win?: WindowLike): string {
  const body = purifierFor(win).sanitize(source, {
    ALLOWED_TAGS: TAGS,
    ALLOWED_ATTR: ["href", "data-align"],
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
    // Not an address, so the address rule above must not apply to it.
    ADD_URI_SAFE_ATTR: ["data-align"],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    RETURN_DOM: true,
    TRUSTED_TYPES_POLICY: null,
  }) as HTMLElement;

  for (const element of body.querySelectorAll("[data-align]")) {
    if (!ALIGNMENTS.has(element.getAttribute("data-align")!)) element.removeAttribute("data-align");
  }
  // Where a link goes can be read before it is followed.
  for (const link of body.querySelectorAll("a[href]")) link.setAttribute("title", link.getAttribute("href")!);
  inlineCode(body);
  linkText(body);
  return body.innerHTML;
}

/** The words that are not already a link or code. */
function proseNodes(root: Element): Text[] {
  const walk = root.ownerDocument.createTreeWalker(root, 4 /* text nodes */);
  const texts: Text[] = [];
  while (walk.nextNode()) texts.push(walk.currentNode as Text);
  return texts.filter((node) => !node.parentElement?.closest("a, pre, code"));
}

/** `backticks` typed in a formatted message show as code, as in a plain one. */
function inlineCode(root: Element): void {
  const doc = root.ownerDocument;
  for (const node of proseNodes(root)) {
    // The capture group puts the code at the odd places.
    const parts = node.data.split(INLINE_CODE);
    if (parts.length === 1) continue;
    node.replaceWith(
      ...parts.map((part, index) => {
        if (index % 2 === 0) return doc.createTextNode(part);
        const code = doc.createElement("code");
        code.textContent = part;
        return code;
      }),
    );
  }
}

/** Turn bare addresses into links, as plain messages do. */
function linkText(root: Element): void {
  const doc = root.ownerDocument;
  for (const node of proseNodes(root)) {
    const parts = linkify(node.data);
    if (!parts.some((part) => "href" in part)) continue;
    node.replaceWith(
      ...parts.map((part) => {
        if (!("href" in part)) return doc.createTextNode(part.text);
        const link = doc.createElement("a");
        link.setAttribute("href", part.href);
        link.setAttribute("target", "_blank");
        link.setAttribute("rel", "noopener noreferrer nofollow");
        link.textContent = part.text;
        return link;
      }),
    );
  }
}

/** True when there is something a plain text message could not show. */
export function isFormatted(root: Element): boolean {
  return root.querySelector("b, strong, i, em, u, s, strike, del, ul, ol, blockquote, pre, code, h3, a, [data-align]") !== null;
}

/** The words of a formatted message: for previews, search and older apps. */
export function plainText(root: Node): string {
  let out = "";
  const newLine = () => {
    if (out !== "" && !out.endsWith("\n")) out += "\n";
  };
  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      out += (node as Text).data.replaceAll(" ", " ");
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    if (element.tagName === "BR") {
      // The last <br> of a block only gives an empty line its height.
      const placeholder = !element.nextSibling && element.parentElement !== root && BLOCKS.has(element.parentElement?.tagName ?? "");
      if (!placeholder) out += "\n";
      else if (element.parentElement!.childNodes.length === 1) out += "\n";
      return;
    }
    const block = BLOCKS.has(element.tagName);
    if (block) newLine();
    if (element.tagName === "LI") {
      const list = element.parentElement;
      out += list?.tagName === "OL" ? `${Array.from(list.children).indexOf(element) + 1}. ` : "• ";
    }
    const from = out.length;
    element.childNodes.forEach(walk);
    const href = element.tagName === "A" ? element.getAttribute("href") : null;
    // A link whose words differ from its address keeps the address visible.
    if (href && !href.includes(out.slice(from).trim())) out += ` (${href})`;
    if (block) newLine();
  };
  root.childNodes.forEach(walk);
  return out.replace(/\n+$/, "");
}
