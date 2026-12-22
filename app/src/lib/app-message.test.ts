import { describe, expect, it } from "vitest";
import { isSilent, parseApp } from "./app-message.ts";
import { searchMessages } from "./search.ts";
import type { MessageRecord } from "./storage.ts";
import { decodeFrame, encodeFrame, type Frame } from "./wire.ts";

const frame = (extra: Record<string, unknown>, kind = "msg") =>
  encodeFrame({
    v: 1, kind, room: "ABC234", sender: "a", id: "m1", ts: 1, conversationId: "c",
    seq: 1, relaySeq: 1, via: "a", text: "hi", ...extra,
  } as unknown as Frame);

const decoded = (extra: Record<string, unknown>, kind?: string) =>
  decodeFrame(frame(extra, kind)) as unknown as { app?: unknown; ttl?: number; text: string };

describe("app field", () => {
  it("keeps only known fields of a good payload", () => {
    expect(parseApp({ t: "game-move", g: "x", m: [4, 0], junk: 1 })).toEqual({ t: "game-move", g: "x", m: [4, 0] });
    expect(parseApp({ t: "poll", q: "Lunch?", o: ["1", "2"] })).not.toBeNull();
  });

  it("refuses hostile or unknown shapes", () => {
    for (const bad of [
      null, [], "x", { t: "nope" },
      { t: "game-invite", game: "chess", to: "a" },
      { t: "game-move", g: "x", m: [] },
      { t: "game-move", g: "x", m: [1.5] },
      { t: "game-move", g: "x", m: Array(65).fill(1) },
      { t: "poll", q: "q", o: ["only"] },
      { t: "poll", q: "q", o: ["a", ""] },
      { t: "vote", p: "x", c: 6 },
      { t: "poll", q: "q".repeat(201), o: ["a", "b"] },
    ]) expect(parseApp(bad)).toBeNull();
  });

  it("survives a direct and a group frame, without a disappearing timer", () => {
    for (const kind of ["msg", "group-msg"]) {
      const out = decoded({ app: { t: "vote", p: "x", c: 1 }, ttl: 24 * 60 * 60 * 1000 }, kind);
      expect(out.app).toEqual({ t: "vote", p: "x", c: 1 });
      if (kind === "msg") expect(out.ttl).toBeUndefined();
    }
  });

  it("drops a bad field and keeps the message", () => {
    const out = decoded({ app: { t: "nope" } });
    expect(out.app).toBeUndefined();
    expect(out.text).toBe("hi");
  });

  it("calls steps silent, and invites and polls not", () => {
    expect(isSilent({ app: { t: "vote", p: "x", c: 0 } })).toBe(true);
    expect(isSilent({ app: { t: "game-invite", game: "ttt", to: "a" } })).toBe(false);
    expect(isSilent({})).toBe(false);
  });

  it("does not find a step in search", () => {
    const message = { id: "1", conversationId: "c", ts: 1, text: "Tic-tac-toe move", app: { t: "game-move", g: "x", m: [1] } } as unknown as MessageRecord;
    expect(searchMessages([{ id: "c", messages: [message] }], "move")).toEqual([]);
  });
});
