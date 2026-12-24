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
});
