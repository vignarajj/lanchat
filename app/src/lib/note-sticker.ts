// Write your own note (0.9): the words are drawn into a note bubble on this
// device and sent as a custom sticker image, so other devices need nothing new.

import { NOTE_BUBBLE } from "./stickers.ts";
import { validStickerData } from "./wire.ts";

export const NOTE_TEXT_MAX = 40;
export const NOTE_COLORS = [
  { name: "Yellow", fill: "#ffe066" },
  { name: "Green", fill: "#7ee0a8" },
  { name: "Blue", fill: "#8fc1ff" },
  { name: "Pink", fill: "#ff9ec4" },
  { name: "Orange", fill: "#ffc46b" },
] as const;

const INK = "#1f1b16";
// The text area inside the bubble, on a 256 grid.
const WIDTH = 204;
const HEIGHT = 124;
const CENTRE_Y = 114;
const SIZES = [56, 48, 40, 34, 28, 24];
const LINE = 1.15;

export type Measure = (text: string, size: number) => number;

export interface NoteLayout {
  lines: string[];
  size: number;
}

/** Fill lines with words; a word wider than a line is cut into pieces. */
function wrap(words: string[], size: number, measure: Measure): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const joined = current ? `${current} ${word}` : word;
    if (measure(joined, size) <= WIDTH) {
      current = joined;
      continue;
    }
    if (current) lines.push(current);
    current = "";
    for (const char of word) {
      if (current && measure(current + char, size) > WIDTH) {
        lines.push(current);
        current = "";
      }
      current += char;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** The largest size at which the note fits its bubble; null when there is nothing to say or it is too long. */
export function layoutNote(text: string, measure: Measure): NoteLayout | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const length = [...words.join(" ")].length;
  if (length === 0 || length > NOTE_TEXT_MAX) return null;
  for (const size of SIZES) {
    // Splitting a word is a last resort, kept for the smallest size.
    const whole = words.every((word) => measure(word, size) <= WIDTH);
    if (!whole && size !== SIZES.at(-1)) continue;
    const lines = wrap(words, size, measure);
    if (lines.length * size * LINE <= HEIGHT) return { lines, size };
  }
  return null;
}

export interface NoteCanvas {
  width: number;
  height: number;
  getContext(type: "2d"): CanvasRenderingContext2D | null;
  toDataURL(type: string, quality?: number): string;
}

export interface NoteOptions {
  /** Test seams; the browser has both. */
  canvas?: () => NoteCanvas;
  path?: (d: string) => Path2D;
}

const font = (size: number): string => `800 ${size}px system-ui, sans-serif`;

/** The note as a sticker data URL. */
export function makeNoteData(text: string, fill: string, options: NoteOptions = {}): string {
  const canvas = (options.canvas ?? (() => document.createElement("canvas")))();
  const path = (options.path ?? ((d) => new Path2D(d)))(NOTE_BUBBLE);
  // A smaller picture is the fallback should the full one not fit a message.
  for (const side of [256, 192]) {
    canvas.width = side;
    canvas.height = side;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser cannot make stickers.");
    const layout = layoutNote(text, (line, size) => {
      ctx.font = font(size);
      return ctx.measureText(line).width;
    });
    if (!layout) throw new Error(`Write up to ${NOTE_TEXT_MAX} characters.`);
    ctx.scale(side / 256, side / 256);
    ctx.save();
    ctx.scale(2, 2);
    ctx.fillStyle = fill;
    ctx.fill(path);
    ctx.lineJoin = "round";
    ctx.lineWidth = 5;
    ctx.strokeStyle = INK;
    ctx.stroke(path);
    ctx.restore();
    ctx.fillStyle = INK;
    ctx.font = font(layout.size);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    layout.lines.forEach((line, i) => {
      ctx.fillText(line, 128, CENTRE_Y + (i - (layout.lines.length - 1) / 2) * layout.size * LINE);
    });
    // Safari answers a WebP request with PNG, which is just as welcome.
    const data = canvas.toDataURL("image/webp", 0.86);
    if (validStickerData(data)) return data;
  }
  throw new Error("That note is too detailed to send.");
}
