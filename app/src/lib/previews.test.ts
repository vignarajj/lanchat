import { describe, expect, it } from "vitest";
import { formatBytes, opensInViewer, previewKind } from "./previews.ts";

describe("previewKind", () => {
  it("previews raster pictures by declared type", () => {
    for (const type of ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"]) {
      expect(previewKind({ name: "x", type })).toBe("image");
    }
    expect(previewKind({ name: "x.JPG", type: "IMAGE/JPEG" })).toBe("image");
  });

  it("never previews SVG or HTML, whatever the name says", () => {
    expect(previewKind({ name: "logo.svg", type: "image/svg+xml" })).toBeNull();
    expect(previewKind({ name: "page.html", type: "text/html" })).toBeNull();
    expect(previewKind({ name: "notes.md", type: "text/html" })).toBeNull();
    expect(previewKind({ name: "doc.pdf", type: "text/html" })).toBeNull();
  });

  it("plays video and audio", () => {
    expect(previewKind({ name: "clip.mp4", type: "video/mp4" })).toBe("video");
    expect(previewKind({ name: "clip.webm", type: "video/webm; codecs=vp9" })).toBe("video");
    expect(previewKind({ name: "voice.m4a", type: "audio/mp4" })).toBe("audio");
  });

  it("opens PDFs by type, or by name when the type is generic", () => {
    expect(previewKind({ name: "a", type: "application/pdf" })).toBe("pdf");
    expect(previewKind({ name: "Report.PDF", type: "" })).toBe("pdf");
    expect(previewKind({ name: "report.pdf", type: "application/octet-stream" })).toBe("pdf");
    expect(previewKind({ name: "report.pdf.exe", type: "" })).toBeNull();
  });

  it("renders Markdown by type, or by name when the type is generic", () => {
    expect(previewKind({ name: "a", type: "text/markdown" })).toBe("markdown");
    expect(previewKind({ name: "a", type: "text/x-markdown; charset=utf-8" })).toBe("markdown");
    expect(previewKind({ name: "README.md", type: "" })).toBe("markdown");
    expect(previewKind({ name: "notes.markdown", type: "text/plain" })).toBe("markdown");
    expect(previewKind({ name: "notes.txt", type: "text/plain" })).toBeNull();
  });

  it("leaves other files download-only", () => {
    expect(previewKind({ name: "a.zip", type: "application/zip" })).toBeNull();
    expect(previewKind({ name: "a", type: "" })).toBeNull();
  });
});

describe("opensInViewer", () => {
  it("is true for pictures, PDFs and Markdown only", () => {
    expect(opensInViewer("image")).toBe(true);
    expect(opensInViewer("pdf")).toBe(true);
    expect(opensInViewer("markdown")).toBe(true);
    expect(opensInViewer("video")).toBe(false);
    expect(opensInViewer("audio")).toBe(false);
    expect(opensInViewer(null)).toBe(false);
  });
});

describe("formatBytes", () => {
  it("uses B, KiB and MiB", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KiB");
    expect(formatBytes(25 * 1024 * 1024)).toBe("25.0 MiB");
  });
});
