// Stable per-identity colour for avatars and icon chips. The neutral theme
// gets its colour from people: the same seed (profile id or name) always maps
// to the same hue, on every device.

export const HUES = ["blue", "violet", "green", "amber", "rose", "cyan", "orange", "pink"] as const;
export type Hue = (typeof HUES)[number];

/** Full class strings, so Tailwind's scanner sees every variant. */
export const HUE_TEXT: Record<Hue, string> = {
  blue: "text-hue-blue",
  violet: "text-hue-violet",
  green: "text-hue-green",
  amber: "text-hue-amber",
  rose: "text-hue-rose",
  cyan: "text-hue-cyan",
  orange: "text-hue-orange",
  pink: "text-hue-pink",
};

export function hueFor(seed: string): Hue {
  // FNV-1a: tiny, fast, well spread for short strings.
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return HUES[(hash >>> 0) % HUES.length]!;
}
