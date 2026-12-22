import { describe, expect, it } from "vitest";
import type { AppPayload } from "./app-message.ts";
import { GAMES, gameState, stepNotice, ownStepPreview, invitePreview } from "./games.ts";
import type { MessageRecord } from "./storage.ts";

let counter = 0;
const msg = (senderId: string, app: AppPayload, id = `m${++counter}`) =>
  ({ id, senderId, conversationId: "c", direction: "in", seq: 0, ts: counter, text: "x", state: "delivered", app }) as MessageRecord;

const invite = () => msg("ann", { t: "game-invite", game: "ttt", to: "ben" }, "g");
const move = (from: string, m: number[]) => msg(from, { t: "game-move", g: "g", m });
const state = (...steps: MessageRecord[]) => {
  const start = invite();
  return gameState(start, [start, ...steps])!;
};

describe("tic-tac-toe rules", () => {
  const ttt = GAMES.ttt!;
  it("wins on every row, column and diagonal", () => {
    const lines = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
    for (const line of lines) {
      const others = [0, 1, 2, 3, 4, 5, 6, 7, 8].filter((c) => !line.includes(c));
      // The other player's two cells are never three in a row.
      const play = ttt.replay([line[0]!, others[0]!, line[1]!, others[1]!, line[2]!])!;
      expect(play.winner).toBe(0);
      expect([...play.line].sort()).toEqual(line);
    }
  });
  it("draws on a full board", () => {
    expect(ttt.replay([0, 1, 2, 4, 3, 5, 7, 6, 8])!.winner).toBe("draw");
  });
  it("refuses a taken cell, a cell off the board and a move after the end", () => {
    expect(ttt.replay([0, 0])).toBeNull();
    expect(ttt.replay([9])).toBeNull();
    expect(ttt.replay([0, 3, 1, 4, 2, 5])).toBeNull();
  });
});

describe("connect four rules", () => {
  const c4 = GAMES.c4!;
  it("drops to the bottom and wins across, up and both diagonals", () => {
    expect(c4.replay([3])!.board[5 * 7 + 3]).toBe(0);
    expect(c4.replay([0, 0, 1, 1, 2, 2, 3])!.winner).toBe(0);
    expect(c4.replay([0, 1, 0, 1, 0, 1, 0])!.winner).toBe(0);
    expect(c4.replay([0, 1, 1, 2, 2, 3, 2, 3, 3, 6, 3])!.winner).toBe(0);
    expect(c4.replay([6, 5, 5, 4, 4, 3, 4, 3, 3, 0, 3])!.winner).toBe(0);
  });
  it("refuses a full column, a column off the board and a move after a win", () => {
    expect(c4.replay([0, 0, 0, 0, 0, 0, 0])).toBeNull();
    expect(c4.replay([7])).toBeNull();
    expect(c4.replay([0, 1, 0, 1, 0, 1, 0, 1])).toBeNull();
  });
  it("draws when the board is full", () => {
    // Columns filled in an order that never makes four.
    const order = [0, 1, 2, 3, 4, 5, 6];
    const moves: number[] = [];
    for (const [first, second] of [[0, 2], [1, 3], [4, 6]] as const) for (let i = 0; i < 3; i++) moves.push(order[first]!, order[second]!, order[second]!, order[first]!);
    for (let i = 0; i < 6; i++) moves.push(5);
    const play = c4.replay(moves);
    expect(play?.winner).toBe("draw");
  });
});

describe("a game in a chat", () => {
  it("waits, is accepted and is won", () => {
    expect(state().status).toBe("waiting");
    expect(state(msg("ben", { t: "game-reply", g: "g", accept: true })).status).toBe("playing");
    const done = state(move("ann", [0]), move("ben", [0, 3]), move("ann", [0, 3, 1]), move("ben", [0, 3, 1, 4]), move("ann", [0, 3, 1, 4, 2]));
    expect(done.status).toBe("won");
    expect(done.winner).toBe("ann");
  });
  it("is rebuilt from the latest move alone", () => {
    expect(state(move("ben", [4, 0, 8, 2])).moves).toEqual([4, 0, 8, 2]);
  });
  it("ignores out-of-turn, forged, rewritten and outsider moves", () => {
    expect(state(move("ben", [4])).moves).toEqual([]);
    expect(state(move("cat", [4])).moves).toEqual([]);
    expect(state(move("ann", [4]), move("ben", [0, 1])).moves).toEqual([4]);
    expect(state(move("ann", [4]), move("ben", [4, 4])).moves).toEqual([4]);
    expect(state(move("ann", [4]), move("ann", [0])).moves).toEqual([4]);
  });
  it("can be declined, withdrawn or resigned", () => {
    expect(state(msg("ben", { t: "game-reply", g: "g", accept: false }), move("ann", [4])).status).toBe("declined");
    expect(state(msg("ann", { t: "game-end", g: "g", how: "cancel" })).status).toBe("cancelled");
    const quit = state(move("ann", [4]), msg("ben", { t: "game-end", g: "g", how: "resign" }));
    expect(quit.status).toBe("resigned");
    expect(quit.winner).toBe("ann");
  });
  it("says whose turn it is only to that player", () => {
    const start = invite();
    const step = move("ann", [4]);
    expect(stepNotice([start], step, "ben")).toBe("Your turn in Tic-tac-toe");
    expect(stepNotice([start], step, "cat")).toBeNull();
    expect(stepNotice([start, step], step, "ben")).toBeNull();
  });
  it("names an invite in the chat list without the text meant for old versions", () => {
    expect(invitePreview(invite().app)).toBe("Tic-tac-toe invite");
    expect(invitePreview(undefined)).toBeNull();
  });
  it("replaces a stale \"Your turn\" after my own step, and only that line", () => {
    const start = invite();
    const step = move("ann", [4]);
    const quit = msg("ann", { t: "game-end", g: "g", how: "resign" });
    expect(ownStepPreview("Your turn in Tic-tac-toe", [start], step, "ann")).toBe("Tic-tac-toe: their turn");
    expect(ownStepPreview("Tic-tac-toe: their turn", [start, step], quit, "ann")).toBe("Tic-tac-toe is over");
    expect(ownStepPreview("see you at noon", [start], step, "ann")).toBeNull();
  });
});
