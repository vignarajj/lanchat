// Where typing goes in the message box. A box that has lost focus keeps no
// cursor of its own: focusing it again puts the cursor at the very start.

/** The saved cursor if it is still inside the box, else the end of the box. */
export function caretIn(box: HTMLElement, saved: Range | null): Range {
  if (saved && box.contains(saved.startContainer)) return saved.cloneRange();
  const range = box.ownerDocument.createRange();
  range.selectNodeContents(box);
  range.collapse(false);
  return range;
}
