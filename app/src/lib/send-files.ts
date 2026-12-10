// Choosing what to send: what a drop or paste carries, and what the send
// button says.

import { MAX_BATCH_FILES } from "./wire.ts";

export interface Picked {
  name: string;
  size: number;
  lastModified?: number;
}

/** Add files to a selection, skipping repeats, up to what one batch holds. */
export function addFiles<T extends Picked>(chosen: T[], more: Iterable<T>): T[] {
  const key = (file: Picked) => `${file.name}\n${file.size}\n${file.lastModified ?? ""}`;
  const seen = new Set(chosen.map(key));
  const result = [...chosen];
  for (const file of more) {
    if (result.length >= MAX_BATCH_FILES) break;
    if (seen.has(key(file))) continue;
    seen.add(key(file));
    result.push(file);
  }
  return result;
}

export function sendLabel(files: number, people: string[]): string {
  const what = files === 0 ? "files" : files === 1 ? "1 file" : `${files} files`;
  if (files === 0 || people.length === 0) return `Send ${what}`;
  return `Send ${what} to ${people.length === 1 ? people[0] : `${people.length} people`}`;
}

/** True while something dragged over the page holds files. */
export function carriesFiles(data: DataTransfer | null): boolean {
  return !!data && Array.from(data.types).includes("Files");
}

/** The files in a drop or paste. Folders are left out. */
export function filesFrom(data: DataTransfer | null): File[] {
  if (!data) return [];
  if (!data.items?.length) return Array.from(data.files);
  const files: File[] = [];
  for (const item of Array.from(data.items)) {
    if (item.kind !== "file" || item.webkitGetAsEntry?.()?.isDirectory) continue;
    const file = item.getAsFile();
    if (file) files.push(file);
  }
  return files;
}
