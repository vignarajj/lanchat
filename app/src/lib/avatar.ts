// Avatar upload: JPEG/PNG only, square-cropped and downscaled locally, then
// stored as a small data URL in the profile (plan §8 identity).

import { AVATAR_MAX_CHARS, safeAvatar } from "./profile.ts";

const INPUT_MAX_BYTES = 5 * 1024 * 1024;
const OUTPUT_SIZE = 96;

export async function imageFileToAvatar(file: File): Promise<string> {
  if (!/^image\/(jpeg|png)$/.test(file.type)) throw new Error("avatar must be JPEG or PNG");
  if (file.size > INPUT_MAX_BYTES) throw new Error("avatar image must be ≤5 MiB");
  const bitmap = await createImageBitmap(file);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = OUTPUT_SIZE;
    canvas.height = OUTPUT_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas unavailable");
    ctx.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      OUTPUT_SIZE,
      OUTPUT_SIZE,
    );
    const url = canvas.toDataURL("image/jpeg", 0.82);
    if (!safeAvatar(url) || url.length > AVATAR_MAX_CHARS) {
      throw new Error("avatar image is too large after compression");
    }
    return url;
  } finally {
    bitmap.close();
  }
}