import { describe, expect, it } from "vitest";
import { HUES, HUE_TEXT, hueFor } from "./hue.ts";

describe("hueFor", () => {
  it("is stable for the same seed", () => {
    expect(hueFor("alice-profile")).toBe(hueFor("alice-profile"));
  });

  it("always returns a palette hue with a class", () => {
    for (const seed of ["", "a", "Bob", "🦊", "grp:123", "x".repeat(200)]) {
      const hue = hueFor(seed);
      expect(HUES).toContain(hue);
      expect(HUE_TEXT[hue]).toMatch(/^text-hue-/);
    }
  });

  it("spreads common seeds across several hues", () => {
    const seen = new Set(Array.from({ length: 64 }, (_, i) => hueFor(`peer-${i}`)));
    expect(seen.size).toBeGreaterThanOrEqual(6);
  });
});
