// Where the chunks of an incoming file go while it arrives.

export interface FileSink {
  /** Resolves when the bytes have been taken, so the sender can be paced. */
  write(bytes: Uint8Array<ArrayBuffer>): Promise<void> | void;
  /** Everything written, once: as one blob, or only its size when it stays on disk. */
  finish(type: string): Promise<Blob | { size: number }>;
  /** Drop what has been written. */
  abort(): Promise<void> | void;
}

/** Holds the file in memory; right for small files. */
export class MemorySink implements FileSink {
  private chunks: Uint8Array<ArrayBuffer>[] = [];

  write(bytes: Uint8Array<ArrayBuffer>): void {
    this.chunks.push(bytes);
  }

  async finish(type: string): Promise<Blob> {
    const blob = new Blob(this.chunks, { type });
    this.chunks = [];
    return blob;
  }

  abort(): void {
    this.chunks = [];
  }
}
