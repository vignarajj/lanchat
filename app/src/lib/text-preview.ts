// What the viewer shows for a text, code, log or diff file. The words are
// only ever set as text, so the file's content can do nothing on the page.

export const TEXT_PREVIEW_MAX = 1024 * 1024;
export const TEXT_PREVIEW_LINES = 5_000;

export type TextPreview =
  | { ok: true; text: string; lines: string[]; total: number }
  | { ok: false; problem: string };

export async function readTextPreview(blob: Blob): Promise<TextPreview> {
  if (blob.size > TEXT_PREVIEW_MAX) {
    return { ok: false, problem: "This file is too large to show here. Save it to open it in another app." };
  }
  const text = await blob.text();
  // Text has no NUL bytes; a program, archive or video does.
  if (text.includes("\u0000")) return { ok: false, problem: "This is not a text file. Save it to open it in another app." };
  const lines = text.split(/\r\n|\r|\n/);
  // A file ending in a newline has no extra empty line.
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  return { ok: true, text, lines: lines.slice(0, TEXT_PREVIEW_LINES), total: lines.length };
}

export function looksLikeDiff(name: string, text: string): boolean {
  return /\.(?:diff|patch)$/i.test(name) || /^(?:diff --git |--- \S.*\r?\n\+\+\+ )/.test(text);
}

export type DiffLine = "add" | "del" | "hunk" | "";

export function diffLine(line: string): DiffLine {
  if (line.startsWith("@@")) return "hunk";
  if (line.startsWith("+++") || line.startsWith("---")) return "hunk";
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  return "";
}
