// Large received files on private disk storage, sealed as they arrive.
//
// A file is a header (magic, 7 random bytes) and then blocks of 1 MiB, each encrypted on its
// own so neither writing nor reading needs the whole file in memory. The nonce holds the
// random bytes, the block number and whether it is the last, so blocks cannot be moved,
// dropped or cut off without the file failing to open.

import type { FileSink } from "./file-sink.ts";
import type { FileStore } from "./file-store.ts";
import type { HistoryVault } from "./history-vault.ts";

const MAGIC = new TextEncoder().encode("LCF1");
const SALT = 7;
const HEADER = MAGIC.length + SALT;
const TAG = 16;
export const BLOCK_BYTES = 1024 * 1024;
/** Sealed files have names of their own, so files from older versions are told apart without reading them. */
const PREFIX = "sealed:";

type Bytes = Uint8Array<ArrayBuffer>;

function nonce(salt: Bytes, index: number, last: boolean): Bytes {
  const iv = new Uint8Array(12);
  iv.set(salt);
  new DataView(iv.buffer).setUint32(SALT, index);
  iv[11] = last ? 1 : 0;
  return iv;
}

export class SealedFileStore implements FileStore {
  constructor(private readonly inner: FileStore, private readonly vault: HistoryVault) {}

  async create(id: string): Promise<FileSink> {
    const sink = await this.inner.create(PREFIX + id);
    const salt = crypto.getRandomValues(new Uint8Array(SALT));
    const header = new Uint8Array(HEADER);
    header.set(MAGIC);
    header.set(salt, MAGIC.length);
    await sink.write(header);
    let block = new Uint8Array(BLOCK_BYTES);
    let used = 0;
    let index = 0;
    let size = 0;
    let work: Promise<void> = Promise.resolve();
    const flush = async (last: boolean): Promise<void> => {
      const clear = block.slice(0, used);
      used = 0;
      await sink.write(await this.vault.block("encrypt", ["disk", id], nonce(salt, index++, last), clear));
    };
    const add = async (bytes: Bytes): Promise<void> => {
      for (let at = 0; at < bytes.length; ) {
        // Only when more is coming, so the last block is known to be the last.
        if (used === BLOCK_BYTES) await flush(false);
        const part = bytes.subarray(at, at + BLOCK_BYTES - used);
        block.set(part, used);
        used += part.length;
        at += part.length;
      }
      size += bytes.length;
    };
    return {
      write: (bytes) => (work = work.then(() => add(bytes))),
      finish: async (type) => {
        await work;
        await flush(true);
        block = new Uint8Array(0);
        const written = await sink.finish(type);
        if (written.size !== HEADER + size + index * TAG) throw new Error("file was not fully written");
        return { size };
      },
      abort: () => sink.abort(),
    };
  }

  /** The readable file. Pieces are handed to the browser as they are opened, not held in the page. */
  async get(id: string): Promise<Blob | undefined> {
    // Left by an older version and not sealed yet. A half-sealed copy may sit beside it.
    const plain = await this.inner.get(id);
    if (plain) return plain;
    const sealed = await this.inner.get(PREFIX + id);
    if (!sealed) return undefined;
    const header = new Uint8Array(await sealed.slice(0, HEADER).arrayBuffer());
    if (header.length !== HEADER || MAGIC.some((byte, i) => header[i] !== byte)) throw new Error("This file is damaged.");
    const salt = header.slice(MAGIC.length);
    const parts: Blob[] = [];
    const step = BLOCK_BYTES + TAG;
    for (let at = HEADER, index = 0; at < sealed.size || index === 0; at += step, index++) {
      const bytes = new Uint8Array(await sealed.slice(at, at + step).arrayBuffer());
      const iv = nonce(salt, index, at + step >= sealed.size);
      parts.push(new Blob([await this.vault.block("decrypt", ["disk", id], iv, bytes)]));
    }
    return new Blob(parts);
  }

  async remove(id: string): Promise<void> {
    await this.inner.remove(id);
    await this.inner.remove(PREFIX + id);
  }

  async list(): Promise<string[]> {
    return [...new Set((await this.inner.list()).map((id) => (id.startsWith(PREFIX) ? id.slice(PREFIX.length) : id)))];
  }

  freeBytes(): Promise<number | undefined> {
    return this.inner.freeBytes();
  }

  /**
   * Seal files left by older versions. One that fails (no space, say) stays as it was, is tried
   * next time and does not hold up the others. Returns how many are left.
   */
  async sealOld(): Promise<number> {
    let left = 0;
    for (const id of (await this.inner.list()).filter((name) => !name.startsWith(PREFIX))) {
      let sink: FileSink | undefined;
      try {
        const plain = await this.inner.get(id);
        if (!plain) continue;
        sink = await this.create(id);
        for (let at = 0; at < plain.size; at += BLOCK_BYTES) {
          await sink.write(new Uint8Array(await plain.slice(at, at + BLOCK_BYTES).arrayBuffer()));
        }
        const done = await sink.finish("");
        if (done.size !== plain.size) throw new Error("file was not fully sealed");
        await this.inner.remove(id);
      } catch {
        left++;
        try {
          await sink?.abort();
        } catch {
          // The half-made copy is replaced by the next attempt.
        }
      }
    }
    return left;
  }
}
