// Personal notes (0.12). They have their own database, so the chat data is not
// touched, a failure here cannot affect chat, and older versions ignore it.
// Nothing in it is ever sent anywhere. Notes are sealed with the same key as the chats.

import { deleteDB, openDB, type DBSchema } from "idb";
import type { Box, HistoryVault } from "./history-vault.ts";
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

/** A stored note. Ones from before 0.14 are whole notes, until `sealNotes` has been over them. */
interface NoteRow {
  id: string;
  updatedAt: number;
  sealed?: Box;
}

interface NotesDB extends DBSchema {
  notes: { key: string; value: NoteRow };
}

let vault: HistoryVault | null = null;
/** Notes can be read and written once the chats are open (and the app lock with them). */
export function openNotesWith(next: HistoryVault): void {
  vault = next;
}

function key(): HistoryVault {
  if (!vault) throw new Error("Notes are not available until this browser's storage opens.");
  return vault;
}

const seal = async ({ id, updatedAt, ...rest }: Note): Promise<NoteRow> => ({ id, updatedAt, sealed: await key().seal(["notes", id], rest) });
const unseal = async (row: NoteRow): Promise<Note> =>
  row.sealed ? { id: row.id, updatedAt: row.updatedAt, ...(await key().open(["notes", row.id], row.sealed)) } : (row as Note);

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
  // v2 holds sealed notes, which v1 of the app would show as empty.
  return openDB<NotesDB>(NOTES_DB_NAME, 2, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) db.createObjectStore("notes", { keyPath: "id" });
    },
  });
}

/** Newest first. */
export function listNotes(): Promise<Note[]> {
  return withNotes(async (db) => (await Promise.all((await db.getAll("notes")).map(unseal))).sort((a, b) => b.updatedAt - a.updatedAt));
}

/** Seal notes written by older versions. */
export function sealNotes(): Promise<void> {
  return withNotes(async (db) => {
    const plain = (await db.getAll("notes")).filter((row) => !row.sealed);
    const rows = await Promise.all(plain.map((row) => seal(row as Note)));
    const tx = db.transaction("notes", "readwrite");
    for (const row of rows) {
      const now = await tx.store.get(row.id);
      if (now && !now.sealed) await tx.store.put(row);
    }
    await tx.done;
  });
}

/** Notes from an export file. Ones already here are left alone. Returns how many were added. */
export async function importNotes(text: string): Promise<number> {
  let list: unknown;
  try {
    list = (JSON.parse(text) as { notes?: unknown }).notes;
  } catch {
    list = undefined;
  }
  if (!Array.isArray(list)) throw new Error("This is not a LAN Chat notes file.");
  const short = (value: unknown, max: number): string => (typeof value === "string" ? value.slice(0, max) : "");
  const time = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : Date.now());
  const have = new Set((await listNotes()).map((note) => note.id));
  let added = 0;
  for (const raw of list as Record<string, unknown>[]) {
    if (raw === null || typeof raw !== "object" || typeof raw.body !== "string") continue;
    const id = short(raw.id, 200) || randomId();
    if (have.has(id)) continue;
    have.add(id);
    const kind = (["text", "code", "json"] as const).find((k) => k === raw.kind) ?? "text";
    await saveNote({ id, title: short(raw.title, NOTE_TITLE_MAX), body: raw.body, kind, lang: short(raw.lang, 40), createdAt: time(raw.createdAt), updatedAt: time(raw.updatedAt) });
    added++;
  }
  return added;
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
  const row = await seal({ ...note, title: note.title.slice(0, NOTE_TITLE_MAX) });
  await withNotes(async (db) => {
    const tx = db.transaction("notes", "readwrite");
    if ((await tx.store.getKey(note.id)) === undefined && (await tx.store.count()) >= NOTES_MAX) {
      await tx.done;
      throw new Error(`You have ${NOTES_MAX} notes. Delete some first.`);
    }
    await tx.store.put(row);
    await tx.done;
  });
}

export function deleteNote(id: string): Promise<void> {
  return withNotes((db) => db.delete("notes", id));
}

export async function eraseNotes(): Promise<void> {
  await deleteDB(NOTES_DB_NAME);
}
