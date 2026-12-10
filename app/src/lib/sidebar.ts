// Whether the desktop menu is folded to icons: a small per-browser preference.

export const SIDEBAR_KEY = "lanchat.sidebar.v1";

export function loadSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === "collapsed";
  } catch {
    return false;
  }
}

export function saveSidebarCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(SIDEBAR_KEY, collapsed ? "collapsed" : "open");
  } catch {
    // The menu still folds for this visit.
  }
}
