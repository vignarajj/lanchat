/** Presentation only. Never include these browser preferences in a profile or export. */
export const APPEARANCE_KEY = "lanchat.appearance.v1";
export const palettes = [
  { name: "Mulberry", sidebar: "#392047", primary: "#007c66", selection: "#e3c7f3" },
  { name: "Lagoon", sidebar: "#103d46", primary: "#007987", selection: "#ade7e3" },
  { name: "Cobalt", sidebar: "#1e3157", primary: "#3456cb", selection: "#c4daff" },
  { name: "Orchard", sidebar: "#223e32", primary: "#427421", selection: "#c9e9b4" },
  { name: "Ember", sidebar: "#4b2530", primary: "#ba462e", selection: "#ffd0b6" },
  { name: "Graphite", sidebar: "#2a2c34", primary: "#595d71", selection: "#dadeec" },
] as const;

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
  const preset = palettes.find((p) => p.name === raw.palette) ?? palettes[0];
  return {
    palette: preset.name,
    primary: typeof raw.primary === "string" && /^#[a-f0-9]{6}$/i.test(raw.primary) ? raw.primary.toLowerCase() : preset.primary,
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
