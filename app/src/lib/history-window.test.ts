import { describe, expect, it } from "vitest";
import { HISTORY_ABOVE, HISTORY_PAGE, earlier, reveal, windowStart } from "./history-window.ts";

const chat = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `m${i}` }));

describe("history window", () => {
  it("draws a short chat whole", () => {
    expect(windowStart(chat(0), null)).toBe(0);
    expect(windowStart(chat(HISTORY_PAGE), null)).toBe(0);
  });

  it("draws only the newest page of a long chat, and follows it", () => {
    expect(windowStart(chat(5000), null)).toBe(5000 - HISTORY_PAGE);
    expect(windowStart(chat(5001), null)).toBe(5001 - HISTORY_PAGE);
  });

  it("holds its top while the person reads, however many messages arrive", () => {
    expect(windowStart(chat(5000), "m4800")).toBe(4800);
    expect(windowStart(chat(5300), "m4800")).toBe(4800);
    // The message it held has expired or been cleared: back to the newest page.
    expect(windowStart(chat(100), "m4800")).toBe(0);
  });

  it("adds a page at a time until it reaches the first message", () => {
    const items = chat(450);
    let from = earlier(items, windowStart(items, null));
    expect(windowStart(items, from)).toBe(50);
    from = earlier(items, windowStart(items, from));
    expect(windowStart(items, from)).toBe(0);
    expect(earlier([], 0)).toBeNull();
  });

  it("draws far enough back for a message jumped to from search", () => {
    const items = chat(5000);
    const from = reveal(items, null, "m1000");
    expect(windowStart(items, from)).toBe(1000 - HISTORY_ABOVE);
    expect(windowStart(items, reveal(items, null, "m10"))).toBe(0);
    // Already on the page, or not in this chat: nothing changes.
    expect(reveal(items, null, "m4999")).toBeNull();
    expect(reveal(items, "m4000", "m4500")).toBe("m4000");
    expect(reveal(items, null, "elsewhere")).toBeNull();
  });
});
