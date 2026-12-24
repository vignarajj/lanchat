// Code blocks in messages: a bar above each one with Wrap, Copy and, when a
// model on this device is set up, Explain. The
// action owns the message's inner HTML, so what it adds is never mixed with
// markup Svelte is tracking. It is only given HTML that is already safe
// (renderRich or our own escaped text).

import { plainText } from "./rich.ts";

const COPIED_MS = 1_500;

/** The code as written. The editor keeps lines as <br> or <div>, not newlines. */
export function codeText(pre: Element): string {
  return plainText(pre);
}

function button(doc: Document, action: string, label: string): HTMLButtonElement {
  const element = doc.createElement("button");
  element.type = "button";
  element.className = "code-btn";
  element.dataset["code"] = action;
  element.textContent = label;
  return element;
}

/** Mark up a block when its language is known; the words stay the same. */
export async function highlightBlock(pre: HTMLElement): Promise<void> {
  // Bold text or links someone put in a block are left as they wrote them.
  if (pre.querySelector(":not(br):not(div)")) return;
  const text = codeText(pre);
  const { highlight, languageFor, guessLanguage, HIGHLIGHT_BLOCK_MAX } = await import("./highlight.ts");
  if (text.length > HIGHLIGHT_BLOCK_MAX) return;
  const lang = pre.dataset["lang"] ? languageFor(pre.dataset["lang"]) : guessLanguage(text);
  if (!lang) return;
  const doc = pre.ownerDocument;
  pre.replaceChildren(
    ...highlight(text, lang).map((token) => {
      if (!token.kind) return doc.createTextNode(token.text);
      const span = doc.createElement("span");
      span.className = `tok-${token.kind}`;
      span.textContent = token.text;
      return span;
    }),
  );
}

/** Put the bar on every code block under `root`. */
export function decorateCode(root: Element, explainable = false, savable = false): void {
  const doc = root.ownerDocument;
  for (const pre of root.querySelectorAll("pre")) {
    const block = doc.createElement("div");
    block.className = "code-block";
    const bar = doc.createElement("div");
    bar.className = "code-bar";
    const wrap = button(doc, "wrap", "Wrap");
    wrap.setAttribute("aria-pressed", "true");
    bar.append(wrap, button(doc, "copy", "Copy"));
    if (explainable) bar.append(button(doc, "explain", "Explain"));
    if (savable) bar.append(button(doc, "save", "Save"));
    const lang = pre.dataset["lang"];
    if (lang) {
      const label = doc.createElement("span");
      label.className = "code-lang";
      label.textContent = lang;
      bar.prepend(label);
    }
    pre.replaceWith(block);
    block.append(bar, pre);
    // A failed load leaves the block as plain text.
    highlightBlock(pre).catch(() => {});
  }
}

async function copy(target: HTMLButtonElement, text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    target.textContent = "Copied";
  } catch {
    target.textContent = "Can’t copy";
  }
  setTimeout(() => (target.textContent = "Copy"), COPIED_MS);
}

export interface CodeContent {
  html: string;
  /** Offer "Explain" on each block. */
  explain?: (code: string) => void;
  /** Offer "Save" (to notes) on each block. */
  save?: (code: string, lang: string) => void;
}

/** Svelte action: show the content in `node`, with the bar on its code blocks. */
export function codeBlocks(node: HTMLElement, content: CodeContent): { update(next: CodeContent): void; destroy(): void } {
  let current = content;
  const show = () => {
    node.innerHTML = current.html;
    decorateCode(node, current.explain !== undefined, current.save !== undefined);
  };
  const press = (event: Event) => {
    const target = (event.target as Element).closest<HTMLButtonElement>("button[data-code]");
    const pre = target?.closest(".code-block")?.querySelector("pre");
    if (!target || !pre) return;
    const action = target.dataset["code"];
    if (action === "copy") void copy(target, codeText(pre));
    else if (action === "explain") current.explain?.(codeText(pre));
    else if (action === "save") current.save?.(codeText(pre), pre.dataset["lang"] ?? "");
    else {
      const wrapped = target.getAttribute("aria-pressed") !== "true";
      target.setAttribute("aria-pressed", String(wrapped));
      pre.classList.toggle("code-nowrap", !wrapped);
    }
  };
  node.addEventListener("click", press);
  show();
  return {
    update(next) {
      const same = next.html === current.html && !!next.explain === !!current.explain && !!next.save === !!current.save;
      current = next;
      if (!same) show();
    },
    destroy: () => node.removeEventListener("click", press),
  };
}
