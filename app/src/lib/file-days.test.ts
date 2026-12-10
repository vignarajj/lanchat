import { describe, expect, it } from "vitest";
import { filesByDay } from "./file-days.ts";
import { canSave, fileState } from "./file-label.ts";
import { MemoryChatStorage } from "./storage-memory.ts";
import type { FileRecord } from "./storage.ts";

const now = new Date(2026, 4, 20, 12).getTime();
const record = (id: string, patch: Partial<FileRecord> = {}): FileRecord => ({
  id, conversationId: "dm", direction: "in", name: id, size: 10, type: "", sha256: "",
  chunkSize: 1, totalChunks: 1, state: "complete", progress: 10, createdAt: now, updatedAt: now, ...patch,
});

describe("the files list", () => {
  it("lists newest first under each day", () => {
    const files = [record("old", { createdAt: now - 86_400_000 }), record("new"), record("earlier", { createdAt: now - 1000 })];
    expect(filesByDay(files, now).map((d) => [d.day, d.files.map((f) => f.id)])).toEqual([
      ["Today", ["new", "earlier"]],
      ["Yesterday", ["old"]],
    ]);
  });

  it("offers Save only when the bytes are here", () => {
    expect(canSave(record("a", { onDisk: true }))).toBe(true);
    expect(canSave(record("a", { blob: new Blob(["x"]) }))).toBe(true);
    expect(canSave(record("a"))).toBe(false);
    expect(canSave(record("a", { onDisk: true, state: "receiving" }))).toBe(false);
  });

  it("describes a transfer without repeating itself", () => {
    expect(fileState(record("a", { state: "declined", error: "declined" }))).toBe("declined");
    expect(fileState(record("a", { state: "failed", error: "stalled" }))).toBe("failed · stalled");
    expect(fileState(record("a", { state: "sending", progress: 5 }))).toBe("sending · 50%");
    expect(fileState(record("a", { direction: "out" }))).toBe("complete");
  });

  it("can read every chat's files at once", async () => {
    const storage = new MemoryChatStorage();
    await storage.putFile(record("a"));
    await storage.putFile(record("b", { conversationId: "grp:g" }));
    expect((await storage.listAllFiles()).map((f) => f.id).sort()).toEqual(["a", "b"]);
  });
});
