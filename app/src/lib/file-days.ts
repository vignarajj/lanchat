import type { FileRecord } from "./storage.ts";
import { dayLabel } from "./time.ts";

/** Newest first, under the day each one was offered. */
export function filesByDay(files: FileRecord[], now: number, locale?: string): { day: string; files: FileRecord[] }[] {
  const days: { day: string; files: FileRecord[] }[] = [];
  for (const file of [...files].sort((a, b) => b.createdAt - a.createdAt)) {
    const day = dayLabel(file.createdAt, now, locale);
    if (days.at(-1)?.day !== day) days.push({ day, files: [] });
    days.at(-1)!.files.push(file);
  }
  return days;
}
