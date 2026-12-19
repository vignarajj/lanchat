// Typed code: ``` fences and `backticks` in a message are shown as code. The
// message itself is not changed, so this also works on history and an older
// app still reads the same words. Everything here is escaped before it is
// built into markup; no tag comes from the sender.

import { linkify } from "./links.ts";

export type Segment =
  | { kind: "text"; text: string }
  | { kind: "inline"; text: string }
  | { kind: "block"; text: string; lang: string };

// A phone keyboard can leave a non-breaking space (U+00A0) beside the marks, and some editors end lines with
// \r\n; neither should stop a fence being a fence.
const FENCE_OPEN = /^[ \u00a0]{0,3}```[ \t\u00a0]*([\w+#.-]{0,20})[ \t\u00a0]*$/;
const FENCE_CLOSE = /^[ \u00a0]{0,3}```[ \t\u00a0]*$/;
const ONE_LINE_FENCE = /^[ \u00a0]{0,3}```(.+?)```[ \t\u00a0]*$/;

/** A backtick pair on one line. Runs of backticks are left as they are. */
export const INLINE_CODE = /(?<!`)`([^`\n]+)`(?!`)/g;

function inline(text: string, out: Segment[]): void {
  let end = 0;
  for (const match of text.matchAll(INLINE_CODE)) {
    if (match.index > end) out.push({ kind: "text", text: text.slice(end, match.index) });
    out.push({ kind: "inline", text: match[1]! });
    end = match.index + match[0].length;
  }
  if (end < text.length) out.push({ kind: "text", text: text.slice(end) });
}

/** Split a message into prose, inline code and fenced blocks. */
export function parseCode(source: string): Segment[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const out: Segment[] = [];
  let prose: string[] = [];
  const flush = () => {
    if (prose.length > 0) inline(prose.join("\n"), out);
    prose = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const single = ONE_LINE_FENCE.exec(lines[i]!);
    if (single) {
      flush();
      out.push({ kind: "block", text: single[1]!, lang: "" });
      continue;
    }
    const open = FENCE_OPEN.exec(lines[i]!);
    if (open) {
      let close = i + 1;
      while (close < lines.length && !FENCE_CLOSE.test(lines[close]!)) close++;
      // A fence nobody closed is just text.
      if (close < lines.length) {
        flush();
        out.push({ kind: "block", text: lines.slice(i + 1, close).join("\n"), lang: open[1]!.toLowerCase() });
        i = close;
        continue;
      }
    }
    prose.push(lines[i]!);
  }
  flush();
  return out;
}

/** True while a fence has been opened and not yet closed. */
export function openFence(source: string): boolean {
  let open = false;
  for (const line of source.replace(/\r\n?/g, "\n").split("\n")) {
    if (open) open = !FENCE_CLOSE.test(line);
    else open = !ONE_LINE_FENCE.test(line) && FENCE_OPEN.test(line);
  }
  return open;
}

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function prose(text: string): string {
  return linkify(text)
    .map((part) =>
      "href" in part
        ? `<a href="${escapeHtml(part.href)}" title="${escapeHtml(part.href)}" target="_blank" rel="noopener noreferrer nofollow">${escapeHtml(part.text)}</a>`
        : escapeHtml(part.text),
    )
    .join("");
}

/** Safe HTML for a plain message with code in it, or null when it has none. */
export function codeHtml(source: string): string | null {
  if (!source.includes("`")) return null;
  const segments = parseCode(source);
  if (segments.every((segment) => segment.kind === "text")) return null;
  return segments
    .map((segment) => {
      if (segment.kind === "inline") return `<code>${escapeHtml(segment.text)}</code>`;
      if (segment.kind === "text") return prose(segment.text);
      const lang = segment.lang ? ` data-lang="${escapeHtml(segment.lang)}"` : "";
      // The parser drops a newline straight after <pre>, so give it one to drop.
      return `<pre${lang}>\n${escapeHtml(segment.text)}</pre>`;
    })
    .join("");
}
