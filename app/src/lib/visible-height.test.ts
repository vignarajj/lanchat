import { describe, expect, it } from "vitest";
import { followVisibleHeight, visibleHeight } from "./visible-height.ts";

describe("visibleHeight", () => {
  it("shrinks the app to what is left above a keyboard", () => {
    expect(visibleHeight({ height: 397.5, scale: 1 }, 753)).toBe(398);
  });

  it("leaves the layout alone without a keyboard", () => {
    expect(visibleHeight({ height: 753, scale: 1 }, 753)).toBeNull();
    // Browser bars sliding in and out change the height a little.
    expect(visibleHeight({ height: 690, scale: 1 }, 753)).toBeNull();
  });

  it("leaves a pinched-in page alone", () => {
    expect(visibleHeight({ height: 376, scale: 2 }, 753)).toBeNull();
  });
});

describe("followVisibleHeight", () => {
  function fakeWindow(layout: number) {
    const style = new Map<string, string>();
    const view = Object.assign(new EventTarget(), { height: layout, scale: 1 });
    const scrolled: number[] = [];
    const win = {
      visualViewport: view,
      scrollTo: (_x: number, y: number) => scrolled.push(y),
      document: {
        documentElement: {
          clientHeight: layout,
          style: { setProperty: (k: string, v: string) => style.set(k, v), removeProperty: (k: string) => style.delete(k) },
        },
      },
    } as unknown as Window;
    const resize = (height: number) => {
      view.height = height;
      view.dispatchEvent(new Event("resize"));
    };
    return { win, style, scrolled, resize };
  }

  it("sets the height while the keyboard is up and clears it afterwards", () => {
    const { win, style, scrolled, resize } = fakeWindow(753);
    const stop = followVisibleHeight(win);
    expect(style.has("--visible-height")).toBe(false);
    resize(397);
    expect(style.get("--visible-height")).toBe("397px");
    expect(scrolled).toEqual([0]);
    resize(753);
    expect(style.has("--visible-height")).toBe(false);
    stop();
    resize(397);
    expect(style.has("--visible-height")).toBe(false);
  });
});
