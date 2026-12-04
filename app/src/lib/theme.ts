// Theme preference (plan §9 2.2): light / dark / system, persisted as a
// small preference. The DOM application is a thin wrapper so the resolution
// logic is unit-testable without a browser.

export type ThemePref = "light" | "dark" | "system";
export const THEME_KEY = "lanchat.theme.v1";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function loadTheme(storage: StorageLike | null = safeStorage()): ThemePref {
  try {
    const raw = storage?.getItem(THEME_KEY);
    return raw === "light" || raw === "dark" || raw === "system" ? raw : "system";
  } catch {
    return "system";
  }
}

export function saveTheme(pref: ThemePref, storage: StorageLike | null = safeStorage()): boolean {
  try {
    storage?.setItem(THEME_KEY, pref);
    return true;
  } catch {
    return false;
  }
}

export function resolveTheme(pref: ThemePref, systemDark: boolean): "light" | "dark" {
  return pref === "system" ? (systemDark ? "dark" : "light") : pref;
}

export function applyTheme(
  pref: ThemePref,
  doc: Pick<Document, "documentElement"> | null = typeof document !== "undefined" ? document : null,
  systemDark: boolean =
    typeof matchMedia !== "undefined" ? matchMedia("(prefers-color-scheme: dark)").matches : true,
): "light" | "dark" {
  const resolved = resolveTheme(pref, systemDark);
  doc?.documentElement.setAttribute("data-theme", resolved);
  return resolved;
}

function safeStorage(): StorageLike | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}