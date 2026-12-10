// Large incoming files are written to the browser's private disk storage
// (OPFS) as they arrive, so they are never held in memory.

import type { FileSink } from "./file-sink.ts";
import type { FileRecord } from "./storage.ts";
import type { FileStoreRequest } from "./file-store.worker.ts";

export interface FileStore {
  /** Start (or replace) the file kept under this transfer id. */
  create(id: string): Promise<FileSink>;
  get(id: string): Promise<Blob | undefined>;
  remove(id: string): Promise<void>;
  list(): Promise<string[]>;
  /** Space the browser will still give this site, when it says. */
  freeBytes(): Promise<number | undefined>;
}

/** A record that has not moved for this long is no longer being received. */
export const STALE_TRANSFER_MS = 10 * 60_000;

export function keepOnDisk(record: FileRecord | undefined, now: number): boolean {
  if (!record?.onDisk) return false;
  if (record.state === "complete") return true;
  // Another tab may be receiving it right now.
  return record.state === "receiving" && now - record.updatedAt < STALE_TRANSFER_MS;
}

/** Remove disk files whose chat entry is gone or never finished. */
export async function sweepFiles(
  store: FileStore,
  lookup: (id: string) => Promise<FileRecord | undefined>,
  now: number,
): Promise<void> {
  for (const id of await store.list()) {
    // A file another tab holds open cannot be removed; leave it.
    if (!keepOnDisk(await lookup(id), now)) await store.remove(id).catch(() => {});
  }
}

export const FILE_DIRECTORY = "incoming-files";
/** Ids come from the other side, so they are encoded into safe names. */
export const diskName = (id: string): string => `f-${encodeURIComponent(id)}`;

class OpfsFileStore implements FileStore {
  private worker: Worker | null = null;
  private next = 1;
  private readonly pending = new Map<number, { resolve: () => void; reject: (error: Error) => void }>();

  private call(request: Omit<FileStoreRequest, "req">, transfer: Transferable[] = []): Promise<void> {
    if (!this.worker) {
      const worker = new Worker(new URL("./file-store.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<{ req: number; error?: string }>) => {
        const waiting = this.pending.get(event.data.req);
        this.pending.delete(event.data.req);
        if (event.data.error) waiting?.reject(new Error(event.data.error));
        else waiting?.resolve();
      };
      worker.onerror = () => {
        for (const waiting of this.pending.values()) waiting.reject(new Error("file storage stopped"));
        this.pending.clear();
        worker.terminate();
        this.worker = null;
      };
      this.worker = worker;
    }
    const req = this.next++;
    return new Promise((resolve, reject) => {
      this.pending.set(req, { resolve, reject });
      this.worker!.postMessage({ ...request, req }, transfer);
    });
  }

  private async directory(): Promise<FileSystemDirectoryHandle> {
    const root = await navigator.storage.getDirectory();
    return root.getDirectoryHandle(FILE_DIRECTORY, { create: true });
  }

  async create(id: string): Promise<FileSink> {
    await this.call({ op: "open", id });
    return {
      write: (bytes) => this.call({ op: "write", id, bytes: bytes.buffer }, [bytes.buffer]),
      finish: async () => {
        await this.call({ op: "close", id });
        const file = await this.get(id);
        if (!file) throw new Error("file was not written");
        return file;
      },
      abort: () => this.remove(id).catch(() => {}),
    };
  }

  async get(id: string): Promise<Blob | undefined> {
    try {
      const handle = await (await this.directory()).getFileHandle(diskName(id));
      return await handle.getFile();
    } catch {
      return undefined;
    }
  }

  remove(id: string): Promise<void> {
    return this.call({ op: "remove", id });
  }

  async list(): Promise<string[]> {
    const directory = (await this.directory()) as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> };
    const ids: string[] = [];
    for await (const name of directory.keys()) {
      if (name.startsWith("f-")) ids.push(decodeURIComponent(name.slice(2)));
    }
    return ids;
  }

  async freeBytes(): Promise<number | undefined> {
    try {
      const { quota, usage } = await navigator.storage.estimate();
      return quota === undefined ? undefined : Math.max(0, quota - (usage ?? 0));
    } catch {
      return undefined;
    }
  }
}

/** Undefined where the browser has no private disk storage. */
export function createFileStore(): FileStore | undefined {
  if (typeof navigator === "undefined" || typeof Worker !== "function") return undefined;
  return typeof navigator.storage?.getDirectory === "function" ? new OpfsFileStore() : undefined;
}
