import { describe, it, expect } from "vitest";
import { buttonInk, cleanAppearance, defaults, palettes } from "./appearance.ts";

describe("workspace preferences", () => {
  it("only accepts known settings, valid palette names and six-digit colours", () => {
    expect(cleanAppearance(null)).toEqual(defaults);
    expect(cleanAppearance({ palette: "missing", primary: "url(test)", size: 100, compact: "yes", extra: 5 })).toEqual(defaults);
    expect(cleanAppearance({ primary: "#AaaBAD", compact: true, previews: false, size: 18 })).toEqual({
      ...defaults, primary: "#aaabad", compact: true, previews: false, size: 18,
    });
    for (const p of palettes) expect(cleanAppearance({ palette: p.name }).primary).toBe(p.primary);
  });

  it("keeps primary buttons readable for light, dark and mid-tone colours", () => {
    expect(buttonInk("#ffffff")).toBe("#000000");
    expect(buttonInk("#000000")).toBe("#ffffff");
    expect(buttonInk("#777777")).toBe("#000000");
    expect(buttonInk("#757575")).toBe("#ffffff");
    expect(buttonInk("#0000ff")).toBe("#ffffff");
    expect(buttonInk("#ffff00")).toBe("#000000");
  });

  it("moves a saved old palette to its replacement and keeps a colour the person picked", () => {
    expect(cleanAppearance({ palette: "Mulberry", primary: "#007c66", compact: true })).toEqual({ ...defaults, compact: true });
    expect(cleanAppearance({ palette: "Lagoon", primary: "#007987" })).toMatchObject({ palette: "Tide", primary: "#0d7580" });
    expect(cleanAppearance({ palette: "Ember" })).toMatchObject({ palette: "Persimmon", primary: "#b4471b" });
    expect(cleanAppearance({ palette: "Cobalt", primary: "#FDCC62" })).toMatchObject({ palette: "Azure", primary: "#fdcc62" });
    expect(cleanAppearance({ palette: "toString" })).toEqual(defaults);
  });

  it("keeps white text readable on every palette's button and sidebar, and dark text on its highlight", () => {
    const luminance = (hex: string) => [1, 3, 5].reduce((sum, at, i) => {
      const v = parseInt(hex.slice(at, at + 2), 16) / 255;
      return sum + [0.2126, 0.7152, 0.0722][i]! * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    }, 0);
    const contrast = (a: string, b: string) => {
      const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
      return (high + 0.05) / (low + 0.05);
    };
    for (const p of palettes) {
      expect(contrast(p.primary, "#ffffff"), p.name).toBeGreaterThanOrEqual(4.5);
      expect(buttonInk(p.primary), p.name).toBe("#ffffff");
      expect(contrast(p.sidebar, "#ffffff"), p.name).toBeGreaterThanOrEqual(7);
      expect(contrast(p.sidebar, p.selection), p.name).toBeGreaterThanOrEqual(7);
    }
  });
});
