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
const line = (d: string, width = 5) =>
  `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const star = (x: number, y: number) =>
  `<path d="M${x} ${y - 13}l4 9 10 1-7 7 2 10-9-5-9 5 2-10-7-7 10-1z" fill="#ffe066" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`;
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
  {
    id: "wink",
    name: "Winking face",
    svg: face("#ffd25a", `<ellipse cx="46" cy="58" rx="6" ry="8" fill="${INK}"/>` + line("M73 58q9-8 18 0") + line("M42 82q22 20 44 0")),
  },
  {
    id: "tongue",
    name: "Face with tongue out",
    svg: face(
      "#ffd25a",
      dotEyes +
        `<path d="M54 86h22v14a11 11 0 0 1-22 0z" fill="#ff6b81" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>` +
        line("M65 88v12", 2.5) +
        line("M40 80q24 18 48 0"),
    ),
  },
  {
    id: "grin",
    name: "Grinning face",
    svg: face(
      "#ffd25a",
      dotEyes +
        `<path d="M34 76h60q-4 28-30 28t-30-28z" fill="#fff" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>` +
        line("M40 90h48M50 78v22M64 78v24M78 78v22", 2.5),
    ),
  },
  {
    id: "kiss",
    name: "Face blowing a kiss",
    svg: face(
      "#ffd25a",
      `<ellipse cx="46" cy="58" rx="6" ry="8" fill="${INK}"/>` +
        line("M73 58q9-8 18 0") +
        line("M60 80q12 4 0 9q12 5 0 10") +
        heart(98, 84),
    ),
  },
  {
    id: "joy",
    name: "Face crying with laughter",
    svg: face(
      "#ffd25a",
      line("M34 58q11-14 22 0M72 58q11-14 22 0") +
        `<path d="M38 74h52q-2 32-26 32t-26-32z" fill="${INK}"/><path d="M50 96q14-10 28 0q-14 12-28 0z" fill="#ff6b81"/>` +
        `<path d="M30 62q-16 6-14 18q10 4 16-8zM98 62q16 6 14 18q-10 4-16-8z" fill="#6fb2ff" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`,
    ),
  },
  {
    id: "cry",
    name: "Crying face",
    svg: face(
      "#ffd25a",
      line("M36 56q10 8 20 0M72 56q10 8 20 0") +
        `<path d="M40 64q-2 22 0 42h12q-2-22 0-40zM88 64q2 22 0 42H76q2-22 0-40z" fill="#6fb2ff" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>` +
        `<path d="M52 94q12-16 24 0z" fill="${INK}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>`,
    ),
  },
  {
    id: "angry",
    name: "Angry face",
    svg: face("#ff8a5a", line("M32 44l24 10M96 44l-24 10", 6) + dotEyes + line("M46 98q18-14 36 0", 6)),
  },
  {
    id: "blush",
    name: "Blushing face",
    svg: face(
      "#ffd25a",
      line("M38 60q8-8 16 0M74 60q8-8 16 0") +
        `<ellipse cx="38" cy="78" rx="13" ry="7" fill="#ff7a7a" opacity=".7"/><ellipse cx="90" cy="78" rx="13" ry="7" fill="#ff7a7a" opacity=".7"/>` +
        line("M52 88q12 10 24 0"),
    ),
  },
  {
    id: "sick",
    name: "Sick face",
    svg: face("#a9d672", line("M38 52l14 8-14 8M90 52l-14 8 14 8") + line("M42 92q6-8 11 0t11 0t11 0t11 0")),
  },
  {
    id: "nervous",
    name: "Nervous face",
    svg: face(
      "#ffd25a",
      dotEyes +
        line("M46 92q6-6 12 0t12 0t12 0") +
        `<path d="M104 30q10 16 0 22q-10-6 0-22z" fill="#6fb2ff" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`,
    ),
  },
  {
    id: "eyeroll",
    name: "Face rolling its eyes",
    svg: face(
      "#ffd25a",
      `<circle cx="45" cy="58" r="12" fill="#fff" stroke="${INK}" stroke-width="4"/><circle cx="83" cy="58" r="12" fill="#fff" stroke="${INK}" stroke-width="4"/>` +
        `<circle cx="47" cy="52" r="5" fill="${INK}"/><circle cx="85" cy="52" r="5" fill="${INK}"/>` +
        line("M50 94h28"),
    ),
  },
  {
    id: "neutral",
    name: "Neutral face",
    svg: face("#ffd25a", dotEyes + line("M42 88h44")),
  },
  {
    id: "smirk",
    name: "Smirking face",
    svg: face(
      "#ffd25a",
      line("M36 54h20M72 54h20", 4) +
        `<path d="M42 56a7 7 0 0 0 12 0zM78 56a7 7 0 0 0 12 0z" fill="${INK}"/>` +
        line("M46 90q24 8 40-12"),
    ),
  },
  {
    id: "party",
    name: "Party face",
    svg: face(
      "#ffd25a",
      dotEyes +
        line("M40 82q24 22 48 0") +
        `<path d="M30 40L40 2l30 24z" fill="#7c5cff" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>` +
        `<circle cx="40" cy="4" r="4" fill="#ffe066" stroke="${INK}" stroke-width="2"/>` +
        `<circle cx="100" cy="18" r="5" fill="#ef3d5a"/><circle cx="116" cy="40" r="4" fill="#3f8cff"/><circle cx="12" cy="52" r="4" fill="#2fbf71"/>`,
    ),
  },
  {
    id: "halo",
    name: "Face with a halo",
    svg: face(
      "#ffd25a",
      `<ellipse cx="64" cy="12" rx="30" ry="8" fill="none" stroke="#ffb300" stroke-width="7"/>` +
        line("M38 60q8-8 16 0M74 60q8-8 16 0") +
        line("M44 82q20 18 40 0"),
    ),
  },
  {
    id: "starstruck",
    name: "Star-struck face",
    svg: face("#ffd25a", star(44, 56) + star(84, 56) + `<path d="M38 80h52q-4 26-26 26t-26-26z" fill="${INK}"/><path d="M52 98q12-8 24 0q-12 9-24 0z" fill="#ff6b81"/>`),
  },
];

/** The speech bubble every note sits in, on a 128 grid. */
export const NOTE_BUBBLE = "M14 22h100a10 10 0 0 1 10 10v50a10 10 0 0 1-10 10H54l-22 22 4-22H14A10 10 0 0 1 4 82V32a10 10 0 0 1 10-10z";

const label = (text: string, y: number, size: number) =>
  `<text x="64" y="${y}" text-anchor="middle" dominant-baseline="central" font-family="system-ui, sans-serif" font-size="${size}" font-weight="800" fill="${INK}">${text}</text>`;

/** `text` may be two lines, split by a newline. */
function note(text: string, fill: string, size: number): string {
  const lines = text.split("\n");
  return svg(
    `<path d="${NOTE_BUBBLE}" fill="${fill}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>` +
      lines.map((line, i) => label(line, 57 + (i - (lines.length - 1) / 2) * size * 1.15, size)).join(""),
  );
}

/** A work sticker: a card with a drawing above its words. */
function work(fill: string, drawing: string, text: string, size = 20): string {
  return svg(
    `<rect x="6" y="6" width="116" height="116" rx="22" fill="${fill}" stroke="${INK}" stroke-width="5"/>` + drawing + label(text, 98, size),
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
  { id: "ok", name: "OK!", svg: note("OK!", "#7ee0a8", 34) },
  { id: "hello", name: "Hello!", svg: note("Hello!", "#8fc1ff", 27) },
  { id: "morning", name: "Good morning", svg: note("Good\nmorning", "#ffe066", 23) },
  { id: "night", name: "Good night", svg: note("Good\nnight", "#c9b8ff", 25) },
  { id: "busy", name: "Busy", svg: note("Busy", "#ff8a7a", 30) },
  { id: "meeting", name: "In a meeting", svg: note("In a\nmeeting", "#ffc46b", 23) },
  { id: "back-soon", name: "Back soon", svg: note("Back\nsoon", "#8fc1ff", 25) },
  { id: "sorry", name: "Sorry!", svg: note("Sorry!", "#ff9ec4", 28) },
  { id: "congrats", name: "Congrats!", svg: note("Congrats!", "#b6f06a", 21) },
  { id: "call-me", name: "Call me?", svg: note("Call me?", "#7ee0a8", 22) },
  { id: "where", name: "Where are you?", svg: note("Where\nare you?", "#ffc46b", 23) },
  { id: "great-work", name: "Great work!", svg: note("Great\nwork!", "#ffe066", 25) },
  { id: "no-worries", name: "No worries", svg: note("No\nworries", "#b6f06a", 24) },
  { id: "agreed", name: "Agreed", svg: note("Agreed", "#c9b8ff", 26) },
  { id: "one-sec", name: "One second", svg: note("One\nsecond", "#d9b38c", 24) },
  { id: "birthday", name: "Happy birthday", svg: note("Happy\nbirthday!", "#ff9ec4", 21) },
];

const WORK: BuiltinSticker[] = [
  {
    id: "review",
    name: "Review?",
    svg: work("#8fc1ff", line("M24 50q40-42 80 0q-40 42-80 0z", 6) + `<circle cx="64" cy="50" r="12" fill="${INK}"/>`, "Review?"),
  },
  {
    id: "merged",
    name: "Merged",
    svg: work(
      "#c9b8ff",
      line("M44 30v46M44 36q0 22 34 24", 6) +
        `<circle cx="44" cy="28" r="9" fill="#fff" stroke="${INK}" stroke-width="5"/><circle cx="44" cy="72" r="9" fill="#fff" stroke="${INK}" stroke-width="5"/><circle cx="82" cy="60" r="9" fill="#fff" stroke="${INK}" stroke-width="5"/>`,
      "Merged",
    ),
  },
  {
    id: "bug",
    name: "Bug",
    svg: work(
      "#ff8a7a",
      line("M40 40l-14-8M40 54H24M40 66l-14 10M88 40l14-8M88 54h16M88 66l14 10M54 22l6 8M74 22l-6 8", 5) +
        `<ellipse cx="64" cy="52" rx="24" ry="28" fill="#fff" stroke="${INK}" stroke-width="5"/>` +
        line("M40 46h48M64 46v34", 5),
      "Bug",
      22,
    ),
  },
  {
    id: "ship-it",
    name: "Ship it",
    svg: work(
      "#ffc46b",
      `<path d="M64 16q24 20 18 52H46q-6-32 18-52z" fill="#fff" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>` +
        `<path d="M46 52l-14 20h16zM82 52l14 20H80z" fill="#ef3d5a" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>` +
        `<circle cx="64" cy="42" r="9" fill="#8fc1ff" stroke="${INK}" stroke-width="4"/>` +
        line("M56 74v8M72 74v8M64 74v12", 4),
      "Ship it",
    ),
  },
  {
    id: "lgtm",
    name: "Looks good to me",
    svg: work(
      "#7ee0a8",
      `<circle cx="64" cy="48" r="32" fill="#fff" stroke="${INK}" stroke-width="5"/>` + line("M48 49l12 12 22-26", 9),
      "LGTM",
      22,
    ),
  },
  {
    id: "blocked",
    name: "Blocked",
    svg: work(
      "#ffe066",
      `<circle cx="64" cy="48" r="32" fill="#ef3d5a" stroke="${INK}" stroke-width="5"/><rect x="44" y="42" width="40" height="12" rx="3" fill="#fff" stroke="${INK}" stroke-width="4"/>`,
      "Blocked",
    ),
  },
  {
    id: "wip",
    name: "Work in progress",
    svg: work(
      "#ffd25a",
      `<path d="M64 18l24 58H40z" fill="#ff8a3d" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>` +
        line("M54 44h20M48 60h32", 6) +
        line("M28 78h72", 7),
      "WIP",
      22,
    ),
  },
  {
    id: "deployed",
    name: "Deployed",
    svg: work(
      "#8fc1ff",
      `<path d="M40 72a18 18 0 0 1-2-36a28 28 0 0 1 52-2a19 19 0 0 1-2 38z" fill="#fff" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>` +
        line("M64 66V40M52 52l12-12 12 12", 6),
      "Deployed",
    ),
  },
  {
    id: "tests-pass",
    name: "Tests pass",
    svg: work(
      "#b6f06a",
      `<path d="M52 18h24M56 18v20L36 72a6 6 0 0 0 5 9h46a6 6 0 0 0 5-9L72 38V18" fill="#fff" stroke="${INK}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<path d="M47 62h34l9 16H38z" fill="#2fbf71" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>`,
      "Tests pass",
      18,
    ),
  },
  {
    id: "build-broke",
    name: "Build broke",
    svg: work(
      "#ff9ec4",
      `<path d="M66 14q4 18 18 28q12 12 6 26q-7 16-26 16t-26-16q-6-16 8-30q0 10 8 12q-4-22 12-36z" fill="#ff8a3d" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>` +
        `<path d="M64 52q14 14 8 24q-8 8-16 0q-4-10 8-24z" fill="#ffe066" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`,
      "Build broke",
      17,
    ),
  },
  {
    id: "standup",
    name: "Standup",
    svg: work(
      "#d9b38c",
      `<circle cx="64" cy="48" r="32" fill="#fff" stroke="${INK}" stroke-width="5"/>` + line("M64 28v20l14 10", 6),
      "Standup",
    ),
  },
  {
    id: "rollback",
    name: "Rolling back",
    svg: work("#ff8a7a", line("M44 26L24 44l20 18", 9) + line("M26 44h50a20 20 0 0 1 0 40H60", 9), "Rollback", 19),
  },
];

export const STICKER_PACKS: StickerPack[] = [
  { id: "faces", name: "Faces", stickers: FACES },
  { id: "notes", name: "Notes", stickers: NOTES },
  { id: "work", name: "Work", stickers: WORK },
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
