import { describe, expect, it } from "vitest";
import { isSilent, parseApp } from "./app-message.ts";
import { reactionsByMessage } from "./reactions.ts";
import type { MessageRecord } from "./storage.ts";

const react = (who: string, seq: number, e: string, m = "m1"): MessageRecord =>
  ({ id: `${who}${seq}`, conversationId: "c", direction: "in", senderId: who, seq, ts: seq, text: "x", state: "delivered", app: { t: "react", m, e } }) as MessageRecord;

describe("reactions", () => {
  it("counts each person's newest choice, whatever order they arrive in", () => {
    const found = reactionsByMessage([react("ben", 2, "❤️"), react("ben", 1, "👍"), react("ana", 1, "❤️")]);
    expect(found.get("m1")).toEqual([{ emoji: "❤️", who: ["ana", "ben"] }]);
  });
  it("forgets a message whose reactions were all taken back", () => {
    expect(reactionsByMessage([react("ben", 1, "👍"), react("ben", 2, "")]).has("m1")).toBe(false);
  });
  it("is a silent step, and only takes the offered emoji", () => {
    expect(parseApp({ t: "react", m: "m1", e: "🎉", extra: 1 })).toEqual({ t: "react", m: "m1", e: "🎉" });
    expect(parseApp({ t: "react", m: "m1", e: "" })).not.toBeNull();
    expect(parseApp({ t: "react", m: "m1", e: "<b>" })).toBeNull();
    expect(parseApp({ t: "react", e: "👍" })).toBeNull();
    expect(isSilent({ app: { t: "react", m: "m1", e: "👍" } })).toBe(true);
  });
});
