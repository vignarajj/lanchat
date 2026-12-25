// Modal focus management (plan §9 6.1): focus the first control on open,
// trap Tab inside, and return focus to the invoking control on close.

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function modalFocus(node: HTMLElement) {
  const previous =
    typeof document !== "undefined" && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const frame = requestAnimationFrame(() => {
    const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (el) => el.offsetParent !== null,
    );
    items[0]?.focus();
  });

  const onKeydown = (event: KeyboardEvent) => {
    if (event.key !== "Tab") return;
    const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (el) => el.offsetParent !== null,
    );
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  node.addEventListener("keydown", onKeydown);
  return {
    destroy() {
      cancelAnimationFrame(frame);
      node.removeEventListener("keydown", onKeydown);
      previous?.focus();
    },
  };
}