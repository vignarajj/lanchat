// Code blocks in messages: a bar above each one with Wrap and Copy. The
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

/** Put the bar on every code block under `root`. */
export function decorateCode(root: Element): void {
  const doc = root.ownerDocument;
  for (const pre of root.querySelectorAll("pre")) {
    const block = doc.createElement("div");
    block.className = "code-block";
    const bar = doc.createElement("div");
    bar.className = "code-bar";
    const wrap = button(doc, "wrap", "Wrap");
    wrap.setAttribute("aria-pressed", "true");
    bar.append(wrap, button(doc, "copy", "Copy"));
    const lang = pre.dataset["lang"];
    if (lang) {
      const label = doc.createElement("span");
      label.className = "code-lang";
      label.textContent = lang;
      bar.prepend(label);
    }
    pre.replaceWith(block);
    block.append(bar, pre);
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

function press(event: Event): void {
  const target = (event.target as Element).closest<HTMLButtonElement>("button[data-code]");
  const pre = target?.closest(".code-block")?.querySelector("pre");
  if (!target || !pre) return;
  if (target.dataset["code"] === "copy") void copy(target, codeText(pre));
  else {
    const wrapped = target.getAttribute("aria-pressed") !== "true";
    target.setAttribute("aria-pressed", String(wrapped));
    pre.classList.toggle("code-nowrap", !wrapped);
  }
}

/** Svelte action: show `html` in `node`, with the bar on its code blocks. */
export function codeBlocks(node: HTMLElement, html: string): { update(next: string): void; destroy(): void } {
  let shown = "";
  const show = (next: string) => {
    if (next === shown) return;
    shown = next;
    node.innerHTML = next;
    decorateCode(node);
  };
  node.addEventListener("click", press);
  show(html);
  return {
    update: show,
    destroy: () => node.removeEventListener("click", press),
  };
}
