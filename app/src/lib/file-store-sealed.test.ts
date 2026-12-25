import "fake-indexeddb/auto";
import { beforeAll, describe, expect, it } from "vitest";
import { openLanChatDB } from "./db.ts";
import { MemoryFileStore } from "./file-store-memory.ts";
import { BLOCK_BYTES, SealedFileStore } from "./file-store-sealed.ts";
import { vaultFor, type HistoryVault } from "./history-vault.ts";

let vault: HistoryVault;
beforeAll(async () => {
  vault = vaultFor(await openLanChatDB({ name: "sealed-files" }));
});

const pattern = (size: number) => Uint8Array.from({ length: size }, (_, i) => (i * 31 + (i >> 8)) & 255);
async function stored(size: number, step = 16 * 1024) {
  const inner = new MemoryFileStore();
  const store = new SealedFileStore(inner, vault);
  const data = pattern(size);
  const sink = await store.create("x");
  const writes: unknown[] = [];
  // Not awaited one by one: order must hold anyway.
  for (let at = 0; at < size; at += step) writes.push(sink.write(data.slice(at, at + step)));
  await Promise.all(writes);
  expect(await sink.finish("")).toEqual({ size });
  return { inner, store, data };
}
const bytes = async (blob: Blob | undefined) => Buffer.from(await blob!.arrayBuffer());

describe("sealed files on disk", () => {
  it.each([0, 1, BLOCK_BYTES - 1, BLOCK_BYTES, BLOCK_BYTES + 1, 2 * BLOCK_BYTES + 5])("come back whole at %i bytes", async (size) => {
    const { store, data } = await stored(size, 50_001);
    expect((await bytes(await store.get("x"))).equals(Buffer.from(data))).toBe(true);
  });

  it("hold none of the original and refuse changed, reordered, cut or swapped content", async () => {
    const { inner, store, data } = await stored(3 * BLOCK_BYTES);
    const raw = await bytes(await inner.get("sealed:x"));
    expect(raw.includes(Buffer.from(data.slice(5000, 5064)))).toBe(false);
    const step = BLOCK_BYTES + 16;
    const [head, one, two, three] = [raw.subarray(0, 11), raw.subarray(11, 11 + step), raw.subarray(11 + step, 11 + 2 * step), raw.subarray(11 + 2 * step)];
    const flipped = Buffer.from(raw);
    flipped[20]! ^= 1;
    for (const bad of [flipped, Buffer.concat([head, two!, one!, three!]), Buffer.concat([head, one!, two!]), head!]) {
      inner.files.set("sealed:x", [new Uint8Array(bad)]);
      await expect(store.get("x")).rejects.toThrow();
    }
    inner.files.set("sealed:y", [new Uint8Array(raw)]);
    await expect(store.get("y")).rejects.toThrow();
  });

  it("seals files from older versions, and keeps the original when that fails", async () => {
    const inner = new MemoryFileStore();
    const store = new SealedFileStore(inner, vault);
    const data = pattern(BLOCK_BYTES + 9);
    inner.files.set("old", [data]);
    const create = inner.create.bind(inner);
    inner.create = async (id) => ({ ...(await create(id)), finish: async () => { throw new Error("disk is full"); } });
    inner.files.set("other", [pattern(5)]);
    // One that fails is counted and does not hold up the next.
    let first = true;
    const failing = inner.create;
    inner.create = (id) => (first ? ((first = false), failing(id)) : create(id));
    expect(await store.sealOld()).toBe(1);
    expect((await inner.list()).sort()).toEqual(["old", "sealed:other"]);
    inner.create = create;
    await store.remove("other");
    expect((await bytes(await store.get("old"))).equals(Buffer.from(data))).toBe(true);
    await store.sealOld();
    expect(await inner.list()).toEqual(["sealed:old"]);
    expect(await store.list()).toEqual(["old"]);
    expect((await bytes(await store.get("old"))).equals(Buffer.from(data))).toBe(true);
    await store.remove("old");
    expect(await inner.list()).toEqual([]);
  });
});
