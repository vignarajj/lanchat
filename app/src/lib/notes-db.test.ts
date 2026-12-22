import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { deleteNote, eraseNotes, kindOf, listNotes, newNote, NOTE_BODY_MAX_BYTES, NOTES_MAX, saveNote, searchNotes, titleFrom } from "./notes-db.ts";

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
