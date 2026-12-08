// What a received or sent file can show inside the app. The declared MIME
// type comes from the sender, so only types that are safe to hand to an
// <img>, <video> or <audio> element, or to the bundled PDF and Markdown
// viewers, get a preview. SVG is never previewed: a blob: URL shares this
// origin, and an SVG opened on its own could run script.

export type PreviewKind = "image" | "video" | "audio" | "pdf" | "markdown";

/** Raster image types every supported browser decodes. */
export const IMAGE_PREVIEW_TYPES: readonly string[] = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
];

/** Markdown larger than this opens as a "save to read" message instead. */
export const MARKDOWN_PREVIEW_MAX = 1024 * 1024;

const MARKDOWN_TYPES = ["text/markdown", "text/x-markdown"];
const MARKDOWN_NAME = /\.(?:md|markdown|mdown|mkd)$/i;
const PDF_NAME = /\.pdf$/i;

function baseType(type: string): string {
  return type.split(";")[0]!.trim().toLowerCase();
}

/** The preview a file gets, or null when it is download-only. */
export function previewKind(file: { name: string; type: string }): PreviewKind | null {
  const type = baseType(file.type);
  if (IMAGE_PREVIEW_TYPES.includes(type)) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  if (type === "application/pdf") return "pdf";
  if (MARKDOWN_TYPES.includes(type)) return "markdown";
  // Some systems send these with no type or a generic one.
  const generic = type === "" || type === "application/octet-stream" || type === "text/plain";
  if (generic && PDF_NAME.test(file.name)) return "pdf";
  if (generic && MARKDOWN_NAME.test(file.name)) return "markdown";
  return null;
}

/** True for kinds that open in the full-screen viewer. */
export function opensInViewer(kind: PreviewKind | null): kind is "image" | "pdf" | "markdown" {
  return kind === "image" || kind === "pdf" || kind === "markdown";
}

/** File size for people: B, KiB or MiB with one decimal. */
export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KiB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MiB`;
}
