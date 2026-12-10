// Writes incoming files to private disk storage. Synchronous access handles
// exist only inside workers, and are the one way to write that every current
// browser supports.

import { FILE_DIRECTORY, diskName } from "./file-store.ts";

export interface FileStoreRequest {
  req: number;
  op: "open" | "write" | "close" | "remove";
  id: string;
  bytes?: ArrayBuffer;
}

interface AccessHandle {
  write(data: Uint8Array): number;
  truncate(size: number): void;
  flush(): void;
  close(): void;
}

const scope = self as unknown as {
  onmessage: (event: MessageEvent<FileStoreRequest>) => void;
  postMessage(message: { req: number; error?: string }): void;
};

const open = new Map<string, AccessHandle>();

async function directory(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(FILE_DIRECTORY, { create: true });
}

function close(id: string): void {
  const handle = open.get(id);
  if (!handle) return;
  open.delete(id);
  try {
    handle.flush();
  } finally {
    handle.close();
  }
}

async function run(request: FileStoreRequest): Promise<void> {
  const { op, id } = request;
  if (op === "open") {
    const file = await (await directory()).getFileHandle(diskName(id), { create: true });
    const handle = await (file as unknown as { createSyncAccessHandle(): Promise<AccessHandle> }).createSyncAccessHandle();
    handle.truncate(0);
    open.set(id, handle);
    return;
  }
  if (op === "write") {
    const handle = open.get(id);
    const bytes = new Uint8Array(request.bytes!);
    if (!handle) throw new Error("file is not open");
    if (handle.write(bytes) !== bytes.length) throw new Error("disk is full");
    return;
  }
  close(id);
  if (op === "remove") {
    try {
      await (await directory()).removeEntry(diskName(id));
    } catch (error) {
      if ((error as DOMException).name !== "NotFoundError") throw error;
    }
  }
}

scope.onmessage = (event) => {
  const { req } = event.data;
  run(event.data).then(
    () => scope.postMessage({ req }),
    (error: unknown) => scope.postMessage({ req, error: String(error) }),
  );
};
