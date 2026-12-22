// Replying with a quote (0.13): the quoted line is ordinary formatted text in the message box, so it
// travels like any message and older versions show it too. Nothing new goes over the wire.

export const QUOTE_MAX = 80;

/** One line naming who is answered and how their message began. */
export function quoteLine(who: string, text: string): string {
  // A quote of a reply shows the reply, not what it was answering.
  const own = text.replace(/^(?:↩ [^\n]*\n)+/, "");
  const words = own.replace(/```[\w+#.-]*|`/g, "").replace(/\s+/g, " ").trim();
  const chars = [...words];
  const short = chars.length > QUOTE_MAX ? `${chars.slice(0, QUOTE_MAX - 1).join("")}…` : words;
  return `↩ ${who}: ${short}`;
}

const escaped = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The message box with a quote on top of what was already typed. */
export function withQuote(line: string, text: string, html: string | null): { text: string; html: string } {
  const rest = html ?? `<div>${text ? escaped(text).replace(/\n/g, "<br>") : "<br>"}</div>`;
  return { text: `${line}\n${text}`, html: `<blockquote>${escaped(line)}</blockquote>${rest}` };
}
