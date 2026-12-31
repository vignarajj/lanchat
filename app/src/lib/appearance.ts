/** Presentation only. Never include these browser preferences in a profile or export. */
export const APPEARANCE_KEY = "lanchat.appearance.v1";
export const palettes = [
  { name: "Iris", sidebar: "#262357", primary: "#5646d8", selection: "#d9d4ff" },
  { name: "Tide", sidebar: "#0f3a42", primary: "#0d7580", selection: "#b5e6e4" },
  { name: "Azure", sidebar: "#14315c", primary: "#1f62c9", selection: "#c6dcff" },
  { name: "Fern", sidebar: "#1c3b2b", primary: "#2b7549", selection: "#c8e9cf" },
  { name: "Persimmon", sidebar: "#4a2316", primary: "#b4471b", selection: "#ffd3bd" },
  { name: "Slate", sidebar: "#262b38", primary: "#505d78", selection: "#dbe0ec" },
] as const;

/** Palettes saved by earlier 0.14.0 builds: the one that replaced each, and the primary colour it had then. */
const renamed: Record<string, { name: string; primary: string }> = {
  Mulberry: { name: "Iris", primary: "#007c66" },
  Lagoon: { name: "Tide", primary: "#007987" },
  Cobalt: { name: "Azure", primary: "#3456cb" },
  Orchard: { name: "Fern", primary: "#427421" },
  Ember: { name: "Persimmon", primary: "#ba462e" },
  Graphite: { name: "Slate", primary: "#595d71" },
};

export interface Appearance {
  palette: string;
  primary: string;
  compact: boolean;
  previews: boolean;
  motion: boolean;
  size: 14 | 16 | 18;
}

export const defaults: Appearance = {
  palette: palettes[0].name, primary: palettes[0].primary, compact: false, previews: true, motion: true, size: 16,
};

export function cleanAppearance(value: unknown): Appearance {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Partial<Appearance>;
  const old = typeof raw.palette === "string" && Object.hasOwn(renamed, raw.palette) ? renamed[raw.palette] : undefined;
  const preset = palettes.find((p) => p.name === (old?.name ?? raw.palette)) ?? palettes[0];
  const saved = typeof raw.primary === "string" && /^#[a-f0-9]{6}$/i.test(raw.primary) ? raw.primary.toLowerCase() : undefined;
  return {
    palette: preset.name,
    // An old palette's own colour moves with the palette; a colour the person picked stays.
    primary: saved === undefined || saved === old?.primary ? preset.primary : saved,
    compact: raw.compact === true,
    previews: raw.previews !== false,
    motion: raw.motion !== false,
    size: raw.size === 14 || raw.size === 18 ? raw.size : 16,
  };
}

export function loadAppearance(): Appearance {
  try {
    return cleanAppearance(JSON.parse(localStorage.getItem(APPEARANCE_KEY) ?? "null"));
  } catch {
    return { ...defaults };
  }
}

// Choose the higher-contrast foreground for the exact user-selected background.
export function buttonInk(hex: string): "#ffffff" | "#000000" {
  const linear = (offset: number) => {
    const v = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
  return (light + 0.05) ** 2 > 0.0525 ? "#000000" : "#ffffff";
}

export function applyAppearance(value: Appearance): void {
  const root = document.documentElement;
  const style = root.style;
  const settings = cleanAppearance(value);
  const preset = palettes.find((p) => p.name === settings.palette) ?? palettes[0];
  style.setProperty("--workspace-base", preset.sidebar);
  style.setProperty("--workspace-selection", preset.selection);
  style.setProperty("--primary", settings.primary);
  style.setProperty("--primary-ink", buttonInk(settings.primary));
  style.setProperty("--message-size", settings.size + "px");
  root.dataset.motion = settings.motion ? "on" : "off";
  root.dataset.density = settings.compact ? "compact" : "comfortable";
  root.dataset.previews = settings.previews ? "show" : "hide";
}

export function updateAppearance(value: Appearance): boolean {
  const settings = cleanAppearance(value);
  applyAppearance(settings);
  try {
    localStorage.setItem(APPEARANCE_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}
