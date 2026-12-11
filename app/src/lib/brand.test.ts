import { describe, expect, it } from "vitest";
import { loadBranding } from "./brand.ts";

const stored = (value: string) => ({ getItem: () => value });

describe("branding kept in the browser", () => {
  it("reads a saved name and logo", () => {
    const saved = { name: "Studio", logo: "data:image/png;base64,iVBORw0KGgo=" };
    expect(loadBranding(stored(JSON.stringify(saved)))).toEqual(saved);
  });

  it("drops anything it would not accept from the server", () => {
    expect(loadBranding(stored('{"name":"  ","logo":"https://example.com/a.png"}'))).toEqual({});
    expect(loadBranding(stored('{"logo":"data:image/svg+xml;base64,PHN2Zy8+"}'))).toEqual({});
    expect(loadBranding(stored("{broken"))).toEqual({});
    expect(loadBranding(null)).toEqual({});
  });
});
