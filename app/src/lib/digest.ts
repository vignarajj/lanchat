// A SHA-256 that can be fed a piece at a time. WebCrypto only hashes a whole
// buffer, so the file is cut into segments, each segment is hashed, and the
// result is the hash of those hashes. Both ends of a transfer do the same.

export const DIGEST_SEGMENT_BYTES = 4 * 1024 * 1024;

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  return new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
}

export class SegmentDigest {
  private buffer: Uint8Array<ArrayBuffer> | null = null;
  private used = 0;
  private readonly parts: Promise<Uint8Array>[] = [];

  constructor(private readonly segmentBytes = DIGEST_SEGMENT_BYTES) {}

  /** Takes a copy, so the caller may reuse or drop `bytes`. */
  update(bytes: Uint8Array): void {
    let offset = 0;
    while (offset < bytes.length) {
      this.buffer ??= new Uint8Array(this.segmentBytes);
      const take = Math.min(bytes.length - offset, this.segmentBytes - this.used);
      this.buffer.set(bytes.subarray(offset, offset + take), this.used);
      this.used += take;
      offset += take;
      if (this.used === this.segmentBytes) this.seal();
    }
  }

  private seal(): void {
    if (!this.buffer || this.used === 0) return;
    this.parts.push(sha256(this.buffer.subarray(0, this.used)));
    this.buffer = null;
    this.used = 0;
  }

  /** Call once, after the last update. */
  async hex(): Promise<string> {
    this.seal();
    const parts = await Promise.all(this.parts);
    const joined = new Uint8Array(parts.length * 32);
    parts.forEach((part, i) => joined.set(part, i * 32));
    return [...(await sha256(joined))].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
}
