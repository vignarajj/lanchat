/**
 * Keeps the app inside what can be seen while an on-screen keyboard is up.
 *
 * Safari on iPhone does not make the page shorter for the keyboard: it keeps the full height and slides
 * the page up, which takes the chat's header off the screen and can leave only blank space above the
 * message box. The visual viewport says what is really visible, so the app is made that tall.
 */

/** A keyboard takes much more than this; browser bars sliding in and out take less. */
const KEYBOARD_AT_LEAST = 150;

export interface Viewport {
  height: number;
  scale: number;
}

/** The height the app should have, or null to leave it to the page's own layout. */
export function visibleHeight(view: Viewport, layoutHeight: number): number | null {
  // Someone who pinched to zoom sees less of the page on purpose; leave it alone.
  if (Math.abs(view.scale - 1) > 0.01) return null;
  return layoutHeight - view.height >= KEYBOARD_AT_LEAST ? Math.round(view.height) : null;
}

/** Sets `--visible-height` on the page while a keyboard is up. Returns how to stop. */
export function followVisibleHeight(win: Window = window): () => void {
  const view = win.visualViewport;
  if (!view) return () => {};
  const root = win.document.documentElement;
  function fit(): void {
    const height = visibleHeight(view!, root.clientHeight);
    if (height === null) root.style.removeProperty("--visible-height");
    else {
      root.style.setProperty("--visible-height", `${height}px`);
      // Undo the slide Safari already made: everything now fits.
      win.scrollTo(0, 0);
    }
  }
  view.addEventListener("resize", fit);
  view.addEventListener("scroll", fit);
  fit();
  return () => {
    view.removeEventListener("resize", fit);
    view.removeEventListener("scroll", fit);
    root.style.removeProperty("--visible-height");
  };
}
