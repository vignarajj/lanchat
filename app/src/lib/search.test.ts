import { describe, expect, it } from "vitest";
import { searchMessages } from "./search.ts";
import type { MessageRecord } from "./storage.ts";

let n = 0;
const message = (text: string, extra: Partial<MessageRecord> = {}): MessageRecord => ({
  id: `m${++n}`, conversationId: "c", direction: "in", senderId: "p", seq: n, ts: n, text, state: "delivered", ...extra,
});

describe("message search", () => {
  it("finds across chats, newest first, whatever the case", () => {
    const old = message("run PNPM test");
    const recent = message("pnpm build failed");
    const hits = searchMessages([{ id: "a", messages: [old] }, { id: "b", messages: [recent, message("nothing")] }], "pnpm");
    expect(hits.map((h) => [h.conversationId, h.messageId, h.match])).toEqual([["b", recent.id, "pnpm"], ["a", old.id, "PNPM"]]);
  });

  it("takes the query as written and wants two characters", () => {
    const chats = [{ id: "a", messages: [message("call f(x) now"), message("fax")] }];
    expect(searchMessages(chats, "f(x")).toHaveLength(1);
    expect(searchMessages(chats, "f")).toHaveLength(0);
    expect(searchMessages(chats, "   ")).toHaveLength(0);
  });

  it("shows and matches code without its marks", () => {
    const chats = [{ id: "a", messages: [message("run `pnpm test` first\n```ts\nconst total = 1;\n```")] }];
    const [hit] = searchMessages(chats, "first");
    expect(hit!.before + hit!.match + hit!.after).toBe("run pnpm test first const total = 1; ");
    expect(searchMessages(chats, "run pnpm")).toHaveLength(1);
  });

  it("still finds a query that includes the marks", () => {
    const chats = [{ id: "a", messages: [message("run `pnpm test` first")] }];
    expect(searchMessages(chats, "`pnpm")[0]!.match).toBe("`pnpm");
  });

  it("skips notices, stickers and disappeared messages", () => {
    const messages = [
      message("secret", { expired: true }),
      message("secret joined", { system: true }),
      message("secret", { timer: 0 }),
      message("secret", { sticker: { data: "x" } as never }),
    ];
    expect(searchMessages([{ id: "a", messages }], "secret")).toEqual([]);
  });

  it("cuts a line around the match and stops at the limit", () => {
    const long = message(`${"a ".repeat(40)}needle\n${"b ".repeat(60)}`);
    const [hit] = searchMessages([{ id: "a", messages: [long] }], "needle");
    expect(hit!.before.startsWith("…")).toBe(true);
    expect(hit!.after.endsWith("…")).toBe(true);
    expect(hit!.after).not.toContain("\n");
    expect(searchMessages([{ id: "a", messages: [message("xx"), message("xx"), message("xx")] }], "xx", 2)).toHaveLength(2);
  });
});
