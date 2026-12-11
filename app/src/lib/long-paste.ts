// A long paste (a log, a stack trace, a config) reads better as a file, and
// past 8 KiB it cannot be a message at all. This decides when to offer that
// and what the file is called.

export const LONG_PASTE_BYTES = 4 * 1024;
export const LONG_PASTE_LINES = 60;

export function isLongPaste(text: string): boolean {
  if (new TextEncoder().encode(text).byteLength > LONG_PASTE_BYTES) return true;
  return text.replace(/\n+$/, "").split("\n").length > LONG_PASTE_LINES;
}

/** Only what the content clearly is gets its own name; the rest is .txt. */
function kindOf(text: string): { ext: string; type: string } {
  const start = text.trimStart();
  if (start.startsWith("{") || start.startsWith("[")) {
    try {
      JSON.parse(start);
      return { ext: "json", type: "application/json" };
    } catch {
      // not JSON after all
    }
  }
  if (/^(?:diff --git |--- \S.*\r?\n\+\+\+ )/.test(start)) return { ext: "diff", type: "text/x-diff" };
  return { ext: "txt", type: "text/plain" };
}

export function pasteFile(text: string, now = new Date()): File {
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  const { ext, type } = kindOf(text);
  return new File([text], `pasted-${stamp}.${ext}`, { type });
}
