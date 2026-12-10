// Compression for the static bundle. A phone on office Wi-Fi downloads about
// a quarter as much. Results are kept in memory, one per file and encoding.
import type { Stats } from "node:fs";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

const brotli = promisify(brotliCompress);
const gz = promisify(gzip);

export type Encoding = "br" | "gzip";

const COMPRESSIBLE = new Set([".html", ".js", ".mjs", ".css", ".json", ".map", ".svg", ".txt", ".wasm"]);

/** Below this the encoding overhead is not worth a round of CPU. */
const MIN_BYTES = 1024;

export function isCompressible(ext: string, size: number): boolean {
  return size >= MIN_BYTES && COMPRESSIBLE.has(ext);
}

/** The encoding to answer an Accept-Encoding header with; Brotli first. */
export function pickEncoding(header: string | undefined): Encoding | null {
  const accepted = new Set<string>();
  for (const part of (header ?? "").toLowerCase().split(",")) {
    const [name, ...params] = part.split(";").map((s) => s.trim());
    const q = params.find((p) => p.startsWith("q="));
    if (name && (q === undefined || Number(q.slice(2)) > 0)) accepted.add(name);
  }
  if (accepted.has("br")) return "br";
  if (accepted.has("gzip")) return "gzip";
  return null;
}

export function createCompressor() {
  // Keyed by inode, not by request path: different spellings of one path
  // (a case-insensitive disk, doubled slashes) share one entry, so a client
  // cannot grow the cache. A rewritten file replaces its entry.
  const cache = new Map<string, { stamp: string; body: Promise<Buffer> }>();
  return (source: Buffer, info: Stats, encoding: Encoding): Promise<Buffer> => {
    const key = `${encoding}:${info.dev}:${info.ino}`;
    const stamp = `${info.mtimeMs}:${source.length}`;
    const hit = cache.get(key);
    if (hit?.stamp === stamp) return hit.body;
    const body =
      encoding === "br"
        ? brotli(source, {
            params: {
              // 9 is within a few percent of 11 and many times faster.
              [constants.BROTLI_PARAM_QUALITY]: 9,
              [constants.BROTLI_PARAM_SIZE_HINT]: source.length,
            },
          })
        : gz(source, { level: 9 });
    cache.set(key, { stamp, body });
    body.catch(() => cache.delete(key));
    return body;
  };
}
