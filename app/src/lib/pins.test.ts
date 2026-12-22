import { describe, expect, it } from "vitest";
import { byListOrder } from "./pins.ts";

const chat = (name: string, lastMessageAt: number, pinnedAt?: number) => ({ name, lastMessageAt, updatedAt: lastMessageAt, ...(pinnedAt ? { pinnedAt } : {}) });

describe("chat list order", () => {
  it("keeps pinned chats above newer ones", () => {
    const list = [chat("new", 30), chat("old pin", 1, 5), chat("pin", 10, 2), chat("older", 20)];
    expect(list.sort(byListOrder).map((c) => c.name)).toEqual(["pin", "old pin", "new", "older"]);
  });
});
