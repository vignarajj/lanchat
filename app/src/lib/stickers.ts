// Stickers (0.5 phase 4).
//
// Built-in packs are original SVG artwork bundled with the app, so a sticker
// message only names `pack` and `id`, and every device draws it locally. No
// sticker is ever fetched from anywhere.
//
// Custom stickers are made from the person's own photo: cropped square,
// scaled down and encoded as a small data URL that travels inside the
// message (see STICKER_DATA_MAX in wire.ts).

import { CUSTOM_STICKER_PACK, STICKER_DATA_MAX, validStickerData, type Sticker } from "./wire.ts";

export interface BuiltinSticker {
  id: string;
  /** Spoken name, also the alt text. */
  name: string;
  svg: string;
}

export interface StickerPack {
  id: string;
  name: string;
  stickers: BuiltinSticker[];
}

/** Most custom stickers kept per browser profile. */
export const MAX_CUSTOM_STICKERS = 60;

const INK = "#1f1b16";

function svg(body: string): string {
  return `<svg viewBox="0 0 128 128" aria-hidden="true">${body}</svg>`;
}

function face(fill: string, features: string): string {
  return svg(
    `<circle cx="64" cy="66" r="54" fill="${fill}" stroke="${INK}" stroke-width="5"/>` +
      `<ellipse cx="44" cy="92" rx="9" ry="5" fill="#ff8a8a" opacity=".45"/>` +
      `<ellipse cx="84" cy="92" rx="9" ry="5" fill="#ff8a8a" opacity=".45"/>` +
      features,
  );
}

const dotEyes = `<ellipse cx="46" cy="58" rx="6" ry="8" fill="${INK}"/><ellipse cx="82" cy="58" rx="6" ry="8" fill="${INK}"/>`;
const heart = (x: number, y: number) =>
  `<path d="M${x} ${y + 9}c-9-6-14-11-14-17a7 7 0 0 1 14-3 7 7 0 0 1 14 3c0 6-5 11-14 17z" fill="#ef3d5a" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`;

const FACES: BuiltinSticker[] = [
  {
    id: "happy",
    name: "Happy face",
    svg: face("#ffd25a", dotEyes + `<path d="M40 80q24 22 48 0" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>`),
  },
  {
    id: "laugh",
    name: "Laughing face",
    svg: face(
      "#ffd25a",
      `<path d="M36 60q10-12 20 0M72 60q10-12 20 0" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>` +
        `<path d="M38 76h52q0 30-26 30t-26-30z" fill="${INK}"/><path d="M50 96q14-10 28 0q-14 10-28 0z" fill="#ff6b81"/>`,
    ),
  },
  {
    id: "love",
    name: "Face with heart eyes",
    svg: face("#ffd25a", heart(46, 50) + heart(82, 50) + `<path d="M44 84q20 16 40 0" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>`),
  },
  {
    id: "wow",
    name: "Surprised face",
    svg: face(
      "#ffd25a",
      `<circle cx="46" cy="56" r="9" fill="#fff" stroke="${INK}" stroke-width="4"/><circle cx="82" cy="56" r="9" fill="#fff" stroke="${INK}" stroke-width="4"/>` +
        `<circle cx="46" cy="57" r="4" fill="${INK}"/><circle cx="82" cy="57" r="4" fill="${INK}"/>` +
        `<ellipse cx="64" cy="92" rx="10" ry="13" fill="${INK}"/>`,
    ),
  },
  {
    id: "sad",
    name: "Sad face",
    svg: face(
      "#9fc6ff",
      dotEyes +
        `<path d="M44 96q20-16 40 0" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>` +
        `<path d="M88 66q6 10 0 14q-6-4 0-14z" fill="#3f8cff" stroke="${INK}" stroke-width="2.5"/>`,
    ),
  },
  {
    id: "cool",
    name: "Face with sunglasses",
    svg: face(
      "#ffd25a",
      `<path d="M28 52h72" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>` +
        `<rect x="32" y="50" width="28" height="18" rx="7" fill="${INK}"/><rect x="68" y="50" width="28" height="18" rx="7" fill="${INK}"/>` +
        `<path d="M48 88q16 8 34-6" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>`,
    ),
  },
  {
    id: "think",
    name: "Thinking face",
    svg: face(
      "#ffd25a",
      `<path d="M36 44q10-6 18 0" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>` +
        `<ellipse cx="46" cy="58" rx="5" ry="7" fill="${INK}"/><ellipse cx="82" cy="58" rx="5" ry="7" fill="${INK}"/>` +
        `<path d="M54 92h22" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>` +
        `<text x="100" y="30" font-family="system-ui, sans-serif" font-size="30" font-weight="800" fill="#7c5cff" stroke="${INK}" stroke-width="1.5">?</text>`,
    ),
  },
  {
    id: "sleepy",
    name: "Sleepy face",
    svg: face(
      "#c9b8ff",
      `<path d="M38 60q8 6 16 0M74 60q8 6 16 0" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>` +
        `<ellipse cx="64" cy="90" rx="7" ry="5" fill="${INK}"/>` +
        `<text x="92" y="34" font-family="system-ui, sans-serif" font-size="22" font-weight="800" fill="${INK}">z</text>` +
        `<text x="106" y="20" font-family="system-ui, sans-serif" font-size="16" font-weight="800" fill="${INK}">z</text>`,
    ),
  },
];

function note(text: string, fill: string, size: number, ink = INK): string {
  return svg(
    `<path d="M14 22h100a10 10 0 0 1 10 10v50a10 10 0 0 1-10 10H54l-22 22 4-22H14A10 10 0 0 1 4 82V32a10 10 0 0 1 10-10z" fill="${fill}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>` +
      `<text x="64" y="57" text-anchor="middle" dominant-baseline="central" font-family="system-ui, sans-serif" font-size="${size}" font-weight="800" fill="${ink}">${text}</text>`,
  );
}

const NOTES: BuiltinSticker[] = [
  { id: "thanks", name: "Thanks!", svg: note("Thanks!", "#7ee0a8", 24) },
  { id: "on-my-way", name: "On my way", svg: note("On my way", "#8fc1ff", 19) },
  { id: "lunch", name: "Lunch?", svg: note("Lunch?", "#ffc46b", 25) },
  { id: "done", name: "Done!", svg: note("Done!", "#b6f06a", 26) },
  { id: "brb", name: "Be right back", svg: note("BRB", "#ff9ec4", 30) },
  { id: "yes", name: "Yes!", svg: note("Yes!", "#ffe066", 28) },
  { id: "nope", name: "Nope", svg: note("Nope", "#ff8a7a", 28) },
  { id: "coffee", name: "Coffee?", svg: note("Coffee?", "#d9b38c", 23) },
];

export const STICKER_PACKS: StickerPack[] = [
  { id: "faces", name: "Faces", stickers: FACES },
  { id: "notes", name: "Notes", stickers: NOTES },
];

export function builtinSticker(pack: string, id: string): BuiltinSticker | undefined {
  return STICKER_PACKS.find((p) => p.id === pack)?.stickers.find((s) => s.id === id);
}

/** Spoken description of a sticker message. */
export function stickerName(sticker: Sticker): string {
  if (sticker.pack === CUSTOM_STICKER_PACK) return "Custom sticker";
  return builtinSticker(sticker.pack, sticker.id)?.name ?? "Sticker";
}

export interface StickerCanvas {
  width: number;
  height: number;
  getContext(type: "2d"): {
    fillStyle: string | CanvasGradient | CanvasPattern;
    fillRect(x: number, y: number, w: number, h: number): void;
    clearRect(x: number, y: number, w: number, h: number): void;
    drawImage(image: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void;
  } | null;
  toDataURL(type: string, quality?: number): string;
}

export interface StickerEncodeOptions {
  /** Test seams; the browser defaults use createImageBitmap and a canvas. */
  decode?: (file: Blob) => Promise<{ width: number; height: number; source: CanvasImageSource; close?: () => void }>;
  canvas?: () => StickerCanvas;
  /** "cover" (default) crops to the centre; "contain" keeps the whole image, padded to a square. */
  fit?: "cover" | "contain";
}

const SIZES = [256, 208, 160, 128];
const QUALITIES = [0.86, 0.72, 0.58, 0.44];

/**
 * Turn a photo into a sticker data URL: centre square crop, at most 256 px,
 * WebP (keeps transparency) or JPEG where WebP encoding is unavailable,
 * shrinking until it fits STICKER_DATA_MAX.
 */
export async function makeStickerData(file: Blob, options: StickerEncodeOptions = {}): Promise<string> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error("Choose a PNG, JPEG, WebP or GIF image.");
  const decode =
    options.decode ??
    (async (blob: Blob) => {
      const bitmap = await createImageBitmap(blob);
      return { width: bitmap.width, height: bitmap.height, source: bitmap, close: () => bitmap.close() };
    });
  const makeCanvas = options.canvas ?? (() => document.createElement("canvas") as unknown as StickerCanvas);
  let image;
  try {
    image = await decode(file);
  } catch {
    throw new Error("That image could not be read.");
  }
  try {
    const side = Math.min(image.width, image.height);
    if (side < 16) throw new Error("That image is too small for a sticker.");
    // The square taken from the image; "contain" reaches past its short edges.
    const box = options.fit === "contain" ? Math.max(image.width, image.height) : side;
    const left = Math.floor((image.width - box) / 2);
    const top = Math.floor((image.height - box) / 2);
    for (const target of SIZES) {
      const size = Math.min(target, box);
      const scale = size / box;
      const sx = Math.max(0, left);
      const sy = Math.max(0, top);
      const sw = Math.min(box, image.width);
      const sh = Math.min(box, image.height);
      const dx = (sx - left) * scale;
      const dy = (sy - top) * scale;
      const canvas = makeCanvas();
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("This browser cannot make stickers.");
      for (const quality of QUALITIES) {
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(image.source, sx, sy, sw, sh, dx, dy, sw * scale, sh * scale);
        const webp = canvas.toDataURL("image/webp", quality);
        // A logo keeps a PNG too: its transparency matters more than the format.
        if ((webp.startsWith("data:image/webp") || options.fit === "contain") && validStickerData(webp)) return webp;
        // No WebP encoder (older Safari): JPEG on white, since JPEG has no alpha.
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, size, size);
        ctx.drawImage(image.source, sx, sy, sw, sh, dx, dy, sw * scale, sh * scale);
        const jpeg = canvas.toDataURL("image/jpeg", quality);
        if (validStickerData(jpeg)) return jpeg;
      }
    }
    throw new Error(`That image is too detailed to fit in a sticker (${STICKER_DATA_MAX} characters).`);
  } finally {
    image.close?.();
  }
}

/** A custom sticker reference for sending. */
export function customSticker(id: string, data: string): Sticker {
  return { pack: CUSTOM_STICKER_PACK, id, data };
}
