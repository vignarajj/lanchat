import { describe, expect, it } from "vitest";
import type { AppPayload } from "./app-message.ts";
import { pollState } from "./polls.ts";
import type { MessageRecord } from "./storage.ts";

let counter = 0;
const msg = (senderId: string, app: AppPayload, seq: number, relaySeq = seq, id = `m${++counter}`) =>
  ({ id, senderId, authorId: senderId, conversationId: "grp:1", direction: "in", seq, relaySeq, ts: 0, text: "x", state: "delivered", app }) as MessageRecord;

const poll = msg("ann", { t: "poll", q: "Lunch?", o: ["12", "13"] }, 1, 1, "p");
const members = ["ann", "ben", "cal"];
const vote = (who: string, c: number, seq: number, relaySeq = seq) => msg(who, { t: "vote", p: "p", c }, seq, relaySeq);
const count = (...steps: MessageRecord[]) => pollState(poll, [poll, ...steps], members)!;

describe("a poll", () => {
  it("takes each member's latest vote, in any order of arrival", () => {
    const steps = [vote("ben", 0, 1, 2), vote("ben", 1, 2, 3), vote("cal", 1, 1, 2)];
    for (const order of [steps, [...steps].reverse()]) {
      expect(count(...order).options.map((o) => o.voters)).toEqual([[], ["ben", "cal"]]);
      expect(count(...order).total).toBe(2);
    }
  });
  it("ignores outsiders and choices it does not have", () => {
    expect(count(vote("eve", 0, 1), vote("ben", 5, 1)).total).toBe(0);
  });
  it("is closed only by its maker, and takes no vote cast after that", () => {
    const close = (who: string) => msg(who, { t: "poll-close", p: "p" }, 9, 5);
    expect(count(close("ben")).closed).toBe(false);
    const closed = count(vote("ben", 0, 1, 4), close("ann"), vote("cal", 1, 1, 6));
    expect(closed.closed).toBe(true);
    expect(closed.total).toBe(1);
  });
});
