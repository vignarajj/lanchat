// Personal notes (0.12). They have their own database, so the chat data is not
// touched, a failure here cannot affect chat, and older versions ignore it.
// Nothing in it is ever sent anywhere.

import { deleteDB, openDB, type DBSchema } from "idb";
import { randomId } from "./profile.ts";

export const NOTES_DB_NAME = "lanchat-notes";
export const NOTES_MAX = 500;
export const NOTE_BODY_MAX_BYTES = 256 * 1024;
export const NOTE_TITLE_MAX = 120;

export type NoteKind = "text" | "code" | "json";

export interface Note {
  id: string;
  title: string;
  body: string;
  kind: NoteKind;
  /** The language of a code note, for highlighting. */
  lang: string;
  createdAt: number;
  updatedAt: number;
}

interface NotesDB extends DBSchema {
  notes: { key: string; value: Note };
}

/** Opened for one job and closed again, so erasing is never blocked by us. */
async function withNotes<T>(work: (db: Awaited<ReturnType<typeof open>>) => Promise<T>): Promise<T> {
  const db = await open();
  try {
    return await work(db);
  } finally {
    db.close();
  }
}

function open() {
  return openDB<NotesDB>(NOTES_DB_NAME, 1, {
    upgrade(db) {
      db.createObjectStore("notes", { keyPath: "id" });
    },
  });
}

/** Newest first. */
export function listNotes(): Promise<Note[]> {
  return withNotes(async (db) => (await db.getAll("notes")).sort((a, b) => b.updatedAt - a.updatedAt));
}

/** Notes holding every word typed, in their title, body or language. */
export function searchNotes(notes: readonly Note[], query: string): Note[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return notes.filter((note) => {
    const text = `${note.title}\n${note.body}\n${note.lang}`.toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** A title from the first line that has words. */
export function titleFrom(body: string): string {
  const line = body.split("\n").map((l) => l.replace(/^```.*$|`/g, "").trim()).find((l) => l !== "") ?? "";
  return line.length > 60 ? `${line.slice(0, 59)}…` : line || "Untitled";
}

/** JSON when the whole text is an object or a list. */
export function kindOf(body: string): NoteKind {
  if (!/^\s*[[{]/.test(body)) return "text";
  try {
    JSON.parse(body);
    return "json";
  } catch {
    return "text";
  }
}

export function newNote(body: string, options: { kind?: NoteKind; lang?: string } = {}, now = Date.now()): Note {
  return {
    id: randomId(),
    title: titleFrom(body),
    body,
    kind: options.kind ?? kindOf(body),
    lang: options.lang ?? "",
    createdAt: now,
    updatedAt: now,
  };
}

export async function saveNote(note: Note): Promise<void> {
  if (new TextEncoder().encode(note.body).length > NOTE_BODY_MAX_BYTES) {
    throw new Error("That note is too big. A note holds 256 KiB.");
  }
  await withNotes(async (db) => {
    const tx = db.transaction("notes", "readwrite");
    if ((await tx.store.getKey(note.id)) === undefined && (await tx.store.count()) >= NOTES_MAX) {
      await tx.done;
      throw new Error(`You have ${NOTES_MAX} notes. Delete some first.`);
    }
    await tx.store.put({ ...note, title: note.title.slice(0, NOTE_TITLE_MAX) });
    await tx.done;
  });
}

export function deleteNote(id: string): Promise<void> {
  return withNotes((db) => db.delete("notes", id));
}

export async function eraseNotes(): Promise<void> {
  await deleteDB(NOTES_DB_NAME);
}
