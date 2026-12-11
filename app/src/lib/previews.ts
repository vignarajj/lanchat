// What a received or sent file can show inside the app. The declared MIME
// type comes from the sender, so only types that are safe to hand to an
// <img>, <video> or <audio> element, or to the bundled PDF and Markdown
// viewers, get a preview; text and code are shown as plain text. SVG is never previewed: a blob: URL shares this
// origin, and an SVG opened on its own could run script.

import { TEXT_PREVIEW_MAX } from "./text-preview.ts";

export type PreviewKind = "image" | "video" | "audio" | "pdf" | "markdown" | "text";

/** Raster image types every supported browser decodes. */
export const IMAGE_PREVIEW_TYPES: readonly string[] = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
];

/** Markdown larger than this is download-only; the viewer checks again. */
export const MARKDOWN_PREVIEW_MAX = 1024 * 1024;

const MARKDOWN_TYPES = ["text/markdown", "text/x-markdown"];
const MARKDOWN_NAME = /\.(?:md|markdown|mdown|mkd)$/i;
const PDF_NAME = /\.pdf$/i;
const TEXT_NAME =
  /(?:\.(?:txt|log|jsonl?|diff|patch|[mc]?[jt]s|[jt]sx|py|sh|bash|zsh|go|rs|java|kts?|dart|swift|[ch]|cc|cpp|hpp|cs|rb|php|sql|ya?ml|toml|ini|cfg|conf|env|xml|csv|tsv|svelte|vue|s?css|gradle|properties)|(?:^|\/)(?:Dockerfile|Makefile|\.gitignore))$/i;
const TEXT_TYPES = new Set([
  "application/json", "application/xml", "application/sql", "application/toml", "application/yaml",
  "application/x-yaml", "application/x-sh", "application/javascript", "application/x-ndjson",
]);
/** Source shown as text would be safe, but these stay download-only. */
const NEVER_TYPES = new Set(["text/html", "application/xhtml+xml", "image/svg+xml"]);

function baseType(type: string): string {
  return type.split(";")[0]!.trim().toLowerCase();
}

/** The preview a file gets, or null when it is download-only. */
export function previewKind(file: { name: string; type: string; size?: number }): PreviewKind | null {
  const kind = kindOf(file);
  // Offer only Save, not an Open that says the file is too large.
  const max = kind === "text" ? TEXT_PREVIEW_MAX : kind === "markdown" ? MARKDOWN_PREVIEW_MAX : Infinity;
  return (file.size ?? 0) > max ? null : kind;
}

function kindOf(file: { name: string; type: string; size?: number }): PreviewKind | null {
  const type = baseType(file.type);
  if (NEVER_TYPES.has(type)) return null;
  // Browsers call a TypeScript file an MPEG stream. A real stream is far
  // larger than this and would fail the text check anyway.
  if (type === "video/mp2t" && /\.m?ts$/i.test(file.name) && (file.size ?? Infinity) <= TEXT_PREVIEW_MAX) return "text";
  if (IMAGE_PREVIEW_TYPES.includes(type)) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  if (type === "application/pdf") return "pdf";
  if (MARKDOWN_TYPES.includes(type)) return "markdown";
  // Some systems send these with no type or a generic one.
  const generic = type === "" || type === "application/octet-stream" || type === "text/plain";
  if (generic && PDF_NAME.test(file.name)) return "pdf";
  if (generic && MARKDOWN_NAME.test(file.name)) return "markdown";
  if (type.startsWith("text/") || TEXT_TYPES.has(type) || TEXT_NAME.test(file.name)) return "text";
  return null;
}

/** True for kinds that open in the full-screen viewer. */
export function opensInViewer(kind: PreviewKind | null): kind is "image" | "pdf" | "markdown" | "text" {
  return kind === "image" || kind === "pdf" || kind === "markdown" || kind === "text";
}

/** File size for people: B, KiB or MiB with one decimal. */
export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KiB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MiB`;
}
