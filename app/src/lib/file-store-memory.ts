// A FileStore that keeps everything in memory, for tests.

import type { FileSink } from "./file-sink.ts";
import type { FileStore } from "./file-store.ts";

export class MemoryFileStore implements FileStore {
  readonly files = new Map<string, Uint8Array<ArrayBuffer>[]>();
  free: number | undefined;

  async create(id: string): Promise<FileSink> {
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    this.files.set(id, chunks);
    return {
      write: (bytes) => {
        chunks.push(bytes);
      },
      finish: async (type) => new Blob(chunks, { type }),
      abort: () => {
        this.files.delete(id);
      },
    };
  }

  async get(id: string): Promise<Blob | undefined> {
    const chunks = this.files.get(id);
    return chunks ? new Blob(chunks) : undefined;
  }

  async remove(id: string): Promise<void> {
    this.files.delete(id);
  }

  async list(): Promise<string[]> {
    return [...this.files.keys()];
  }

  async freeBytes(): Promise<number | undefined> {
    return this.free;
  }
}
