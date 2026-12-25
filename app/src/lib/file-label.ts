// How a file transfer is described wherever it is listed.

import type { FileRecord } from "./storage.ts";

/** The bytes are in this browser, wherever they are kept. */
export const hasBytes = (file: FileRecord): boolean => file.blob !== undefined || file.saved === true || file.onDisk === true;

const percent = (file: FileRecord): number => Math.round((file.progress / Math.max(1, file.size)) * 100);

export function fileState(file: FileRecord): string {
  switch (file.state) {
    // Not offered yet, or offered and unanswered.
    case "offering":
      return "waiting to send…";
    case "waiting":
      return file.direction === "in" ? "accept to receive" : "waiting for consent…";
    case "sending":
      return `sending · ${percent(file)}%`;
    case "receiving":
      return `receiving · ${percent(file)}%`;
    case "complete":
      // The sender still has its original, so only a received file can be lost.
      return file.direction === "in" && !hasBytes(file) ? "complete · bytes no longer stored" : "complete";
    case "declined":
    case "cancelled":
    case "interrupted":
    case "failed":
      // "declined" alone, or with the reason when it says more.
      return file.error && file.error !== file.state ? `${file.state} · ${file.error}` : file.state;
    default:
      return file.state;
  }
}

export function canSave(file: FileRecord): boolean {
  return file.state === "complete" && hasBytes(file);
}
