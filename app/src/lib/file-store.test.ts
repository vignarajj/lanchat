import { describe, expect, it } from "vitest";
import { STALE_TRANSFER_MS, keepOnDisk, sweepFiles } from "./file-store.ts";
import { MemoryFileStore } from "./file-store-memory.ts";
import type { FileRecord } from "./storage.ts";

const now = 1_000_000_000;
const record = (patch: Partial<FileRecord>): FileRecord => ({
  id: "x", conversationId: "dm", direction: "in", name: "a", size: 1, type: "", sha256: "",
  chunkSize: 1, totalChunks: 1, state: "complete", progress: 1, createdAt: now, updatedAt: now,
  onDisk: true, ...patch,
});

describe("disk files", () => {
  it("keeps finished files and ones still arriving, nothing else", () => {
    expect(keepOnDisk(record({}), now)).toBe(true);
    expect(keepOnDisk(record({ state: "receiving" }), now)).toBe(true);
    expect(keepOnDisk(record({ state: "receiving", updatedAt: now - STALE_TRANSFER_MS }), now)).toBe(false);
    expect(keepOnDisk(record({ state: "cancelled" }), now)).toBe(false);
    expect(keepOnDisk(record({ onDisk: undefined }), now)).toBe(false);
    expect(keepOnDisk(undefined, now)).toBe(false);
  });

  it("sweeps files whose chat entry is gone", async () => {
    const store = new MemoryFileStore();
    for (const id of ["kept", "orphan", "failed"]) (await store.create(id)).write(new Uint8Array([1]));
    const records: Record<string, FileRecord> = { kept: record({ id: "kept" }), failed: record({ state: "failed" }) };
    await sweepFiles(store, async (id) => records[id], now);
    expect(await store.list()).toEqual(["kept"]);
  });
});
