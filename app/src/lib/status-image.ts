// Photo status input/compression (plan §9 5.1).
//
// JPEG/PNG only, ≤5 MiB input, ≤20 megapixels. Decoding and re-encoding via
// canvas strips metadata. Output is JPEG bounded to ≤1 MiB.

import { STATUS_MAX_BYTES, STATUS_MAX_PIXELS } from "./wire.ts";

export const STATUS_INPUT_MAX_BYTES = 5 * 1024 * 1024;
const MAX_DIMENSION = 1920;

export interface CompressedStatusImage {
  blob: Blob;
  mime: "image/jpeg";
  width: number;
  height: number;
}

export async function compressStatusImage(file: File): Promise<CompressedStatusImage> {
  if (file.type !== "image/jpeg" && file.type !== "image/png") {
    throw new Error("status photo must be JPEG or PNG");
  }
  if (file.size > STATUS_INPUT_MAX_BYTES) throw new Error("status photo must be ≤5 MiB");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("could not decode image");
  }
  try {
    if (bitmap.width * bitmap.height > STATUS_MAX_PIXELS) {
      throw new Error("status photo must be ≤20 megapixels");
    }
    let width = bitmap.width;
    let height = bitmap.height;
    const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height));
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));

    for (let attempt = 0; attempt < 8; attempt++) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("canvas unavailable");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);
      const quality = Math.max(0.45, 0.85 - attempt * 0.06);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", quality),
      );
      if (blob && blob.size <= STATUS_MAX_BYTES) {
        return { blob, mime: "image/jpeg", width, height };
      }
      width = Math.max(1, Math.round(width * 0.8));
      height = Math.max(1, Math.round(height * 0.8));
    }
    throw new Error("could not compress status photo to ≤1 MiB");
  } finally {
    bitmap.close();
  }
}