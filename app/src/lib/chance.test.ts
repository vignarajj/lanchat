import { describe, expect, it } from "vitest";
import { pick, rollDie, tossCoin } from "./chance.ts";

describe("dice and coin", () => {
  it("covers every face and both sides", () => {
    expect([0, 1, 2, 3, 4, 5].map((v) => rollDie(() => v))).toEqual([1, 2, 3, 4, 5, 6].map((n) => `🎲 Rolled a ${n} (1 to 6)`));
    expect(tossCoin(() => 0)).toMatch(/heads$/);
    expect(tossCoin(() => 1)).toMatch(/tails$/);
  });
  it("draws again for the numbers that would favour a face", () => {
    const values = [2 ** 32 - 1, 7];
    expect(pick(6, () => values.shift()!)).toBe(1);
  });
  it("stays in range with the browser's random numbers", () => {
    for (let i = 0; i < 200; i++) expect(pick(6)).toBeLessThan(6);
  });
});
