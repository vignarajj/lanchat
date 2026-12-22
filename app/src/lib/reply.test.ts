import { describe, expect, it } from "vitest";
import { QUOTE_MAX, quoteLine, withQuote } from "./reply.ts";

describe("reply with a quote", () => {
  it("names the person and keeps one short line", () => {
    expect(quoteLine("Ben", "Lunch?\n\n  at one")).toBe("↩ Ben: Lunch? at one");
    const long = quoteLine("Ben", "x".repeat(500));
    expect([...long].length).toBe("↩ Ben: ".length + QUOTE_MAX);
    expect(long.endsWith("…")).toBe(true);
  });
  it("leaves out code marks and the quote inside a reply", () => {
    expect(quoteLine("Ana", "```js\nconst a = 1;\n```")).toBe("↩ Ana: const a = 1;");
    expect(quoteLine("Ana", "↩ Ben: Lunch?\nyes")).toBe("↩ Ana: yes");
  });
  it("keeps what was already typed, and never turns text into markup", () => {
    expect(withQuote("↩ <b>: hi", "a <i>\nb", null)).toEqual({
      text: "↩ <b>: hi\na <i>\nb",
      html: "<blockquote>↩ &lt;b&gt;: hi</blockquote><div>a &lt;i&gt;<br>b</div>",
    });
    expect(withQuote("↩ Ben: hi", "", null).html).toBe("<blockquote>↩ Ben: hi</blockquote><div><br></div>");
    expect(withQuote("↩ Ben: hi", "bold", "<b>bold</b>").html).toBe("<blockquote>↩ Ben: hi</blockquote><b>bold</b>");
  });
});
