// How much of a long chat is drawn. Every message is kept and searchable; only the ones near where
// the person is reading are put on the page, because thousands of bubbles make a phone slow.

/** Messages drawn when a chat is opened, and added each time earlier ones are asked for. */
export const HISTORY_PAGE = 200;
/** Messages drawn above one that was jumped to, so it is not the first thing on the page. */
export const HISTORY_ABOVE = 50;

/**
 * Index of the first item to draw. `from` is the key of the item the person is reading from; with
 * null (or a key that is gone) the newest page is drawn and follows new messages.
 */
export function windowStart(items: { key: string }[], from: string | null): number {
  if (from !== null) {
    const at = items.findIndex((item) => item.key === from);
    if (at >= 0) return at;
  }
  return Math.max(0, items.length - HISTORY_PAGE);
}

/** The `from` that draws one page more than `start` does. */
export function earlier(items: { key: string }[], start: number): string | null {
  return items[Math.max(0, start - HISTORY_PAGE)]?.key ?? null;
}

/** The `from` to use so the item `key` is drawn; unchanged when it already is, or is not here. */
export function reveal(items: { key: string }[], from: string | null, key: string): string | null {
  const at = items.findIndex((item) => item.key === key);
  if (at < 0 || at >= windowStart(items, from)) return from;
  return items[Math.max(0, at - HISTORY_ABOVE)]!.key;
}
