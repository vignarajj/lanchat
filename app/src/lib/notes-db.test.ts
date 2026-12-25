import "fake-indexeddb/auto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { deleteNote, eraseNotes, kindOf, listNotes, newNote, NOTE_BODY_MAX_BYTES, NOTES_MAX, saveNote, searchNotes, titleFrom, importNotes, NOTES_DB_NAME, openNotesWith, sealNotes } from "./notes-db.ts";
import { openDB } from "idb";
import { openLanChatDB } from "./db.ts";
import { vaultFor } from "./history-vault.ts";

beforeAll(async () => openNotesWith(vaultFor(await openLanChatDB({ name: "notes-test" }))));
beforeEach(() => eraseNotes());

describe("notes", () => {
  it("are saved, updated, listed newest first and deleted", async () => {
    const first = newNote("one", {}, 1);
    await saveNote(first);
    await saveNote(newNote("two", {}, 2));
    await saveNote({ ...first, body: "one again", updatedAt: 3 });
    expect((await listNotes()).map((n) => n.body)).toEqual(["one again", "two"]);
    await deleteNote(first.id);
    expect((await listNotes()).length).toBe(1);
  });
  it("are sealed in storage, older ones included", async () => {
    const old = await openDB(NOTES_DB_NAME, 1, { upgrade: (db) => void db.createObjectStore("notes", { keyPath: "id" }) });
    await old.put("notes", { ...newNote("old secret"), id: "old" });
    old.close();
    await sealNotes();
    await saveNote(newNote("new secret"));
    const raw = await openDB(NOTES_DB_NAME);
    expect(JSON.stringify(await raw.getAll("notes"))).not.toContain("secret");
    raw.close();
    expect((await listNotes()).map((n) => n.body).sort()).toEqual(["new secret", "old secret"]);
  });
  it("come back from an export file once, and refuse other files", async () => {
    const note = newNote("kept", { kind: "code", lang: "js" });
    const file = JSON.stringify({ notes: [note, null, { body: 3 }, { id: "x", body: "bare" }] });
    expect(await importNotes(file)).toBe(2);
    expect(await importNotes(file)).toBe(0);
    expect(await listNotes()).toContainEqual(note);
    await expect(importNotes("{}")).rejects.toThrow("notes file");
    await expect(importNotes("nope")).rejects.toThrow("notes file");
  });
  it("are all gone after erasing", async () => {
    await saveNote(newNote("secret"));
    await eraseNotes();
    expect(await listNotes()).toEqual([]);
  });
  it("have limits on size and number", async () => {
    await expect(saveNote(newNote("x".repeat(NOTE_BODY_MAX_BYTES + 1)))).rejects.toThrow("too big");
    for (let i = 0; i < NOTES_MAX; i++) await saveNote(newNote(`n${i}`));
    await expect(saveNote(newNote("one more"))).rejects.toThrow("Delete some");
    const [existing] = await listNotes();
    await saveNote({ ...existing!, body: "still editable" });
  });
  it("name themselves and notice JSON", () => {
    expect(titleFrom("\n```js\nconst a = 1;\n```")).toBe("const a = 1;");
    expect(titleFrom("   ")).toBe("Untitled");
    expect(kindOf(' {"a": 1}')).toBe("json");
    expect(kindOf("{not json")).toBe("text");
    expect(kindOf("42")).toBe("text");
  });
});

describe("searching notes", () => {
  const notes = [newNote("Wifi word is Otter"), newNote("const a = 1;", { kind: "code", lang: "js" })];
  it("needs every word, in any case, and looks at the language", () => {
    expect(searchNotes(notes, "otter WIFI")).toEqual([notes[0]]);
    expect(searchNotes(notes, "js")).toEqual([notes[1]]);
    expect(searchNotes(notes, "otter js")).toEqual([]);
    expect(searchNotes(notes, "  ")).toEqual(notes);
  });
});
