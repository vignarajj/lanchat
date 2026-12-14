import { describe, expect, it } from "vitest";
import {
  CHUNK_BYTES,
  MAX_FILE_BYTES,
  conversationIdFor,
  decodeChunk,
  decodeFrame,
  encodeChunk,
  encodeFrame,
  expectedChunks,
  sanitizeFileName,
  safeFileType,
  sha256Hex,
  textBytes,
  validOfferShape,
  validText,
  validMessageText,
  type MessageFrame,
} from "./wire.ts";

describe("wire validation", () => {
  it("derives stable direct conversation ids independent of join order", () => {
    expect(conversationIdFor("b", "a")).toBe(conversationIdFor("a", "b"));
    expect(conversationIdFor("a", "b")).not.toBe(conversationIdFor("a", "c"));
  });

  it("bounds the text of one frame, and of a whole message, in UTF-8 bytes", () => {
    expect(textBytes("😀")).toBe(4);
    expect(validText("a".repeat(32 * 1024))).toBe(true);
    expect(validText("a".repeat(32 * 1024 + 1))).toBe(false);
    expect(validText("😀".repeat(8192))).toBe(true);
    expect(validText("😀".repeat(8193))).toBe(false);
    expect(validMessageText("a".repeat(1024 * 1024))).toBe(true);
    expect(validMessageText("a".repeat(1024 * 1024 + 1))).toBe(false);
  });

  it("sanitizes filenames without trusting paths or extensions", () => {
    expect(sanitizeFileName("..\\..\\evil.exe")).toBe("evil.exe");
    expect(sanitizeFileName("/tmp/photo.png")).toBe("photo.png");
    expect(sanitizeFileName("  \u0000  ")).toBe("file");
    expect(sanitizeFileName("")).toBe("file");
    const long = sanitizeFileName(`${"a".repeat(200)}.txt`);
    expect([...long].length).toBeLessThanOrEqual(120);
    expect(long.endsWith(".txt")).toBe(true);
    expect(safeFileType("text/plain")).toBe("text/plain");
    expect(safeFileType("not a mime")).toBe("application/octet-stream");
    expect(safeFileType("<script>")).toBe("application/octet-stream");
  });

  it("validates offer bounds including zero-byte files", () => {
    expect(expectedChunks(0, CHUNK_BYTES)).toBe(0);
    expect(expectedChunks(1, CHUNK_BYTES)).toBe(1);
    expect(expectedChunks(CHUNK_BYTES * 2, CHUNK_BYTES)).toBe(2);
    expect(validOfferShape({ size: 0, chunkSize: CHUNK_BYTES, totalChunks: 0 })).toBe(true);
    expect(validOfferShape({ size: MAX_FILE_BYTES, chunkSize: CHUNK_BYTES, totalChunks: expectedChunks(MAX_FILE_BYTES, CHUNK_BYTES) })).toBe(true);
    expect(validOfferShape({ size: MAX_FILE_BYTES + 1, chunkSize: CHUNK_BYTES, totalChunks: 1 })).toBe(false);
    expect(validOfferShape({ size: 10, chunkSize: CHUNK_BYTES + 1, totalChunks: 1 })).toBe(false);
    expect(validOfferShape({ size: 10, chunkSize: CHUNK_BYTES, totalChunks: 2 })).toBe(false);
  });

  it("round-trips valid frames and rejects malformed/oversized input", () => {
    const msg: MessageFrame = {
      v: 1,
      kind: "msg",
      room: "ABC234",
      conversationId: conversationIdFor("a", "b"),
      sender: "a",
      id: "m1",
      ts: 1,
      seq: 0,
      text: "hello",
    };
    expect(decodeFrame(encodeFrame(msg))).toEqual(msg);
    expect(decodeFrame("{")).toBeNull();
    expect(decodeFrame(JSON.stringify({ ...msg, v: 2 }))).toBeNull();
    expect(decodeFrame(JSON.stringify({ ...msg, text: "x".repeat(32 * 1024 + 1) }))).toBeNull();
    // A piece of a longer message is a piece: which, of how many, within bounds.
    expect(decodeFrame(JSON.stringify({ ...msg, part: { i: 0, n: 3 } }))?.kind).toBe("msg");
    for (const part of [{ i: 3, n: 3 }, { i: 0, n: 1 }, { i: -1, n: 3 }, { i: 0, n: 5000 }, { i: "0", n: 3 }]) {
      expect(decodeFrame(JSON.stringify({ ...msg, part }))).toBeNull();
    }
    expect(decodeFrame(JSON.stringify({ ...msg, seq: -1 }))).toBeNull();
    expect(decodeFrame(JSON.stringify({ ...msg, kind: "file-offer" }))).toBeNull();
    expect(
      decodeFrame(
        JSON.stringify({
          v: 1,
          kind: "file-offer",
          room: "ABC234",
          conversationId: "c",
          sender: "a",
          id: "t1",
          ts: 1,
          name: "x",
          size: MAX_FILE_BYTES + 1,
          fileType: "text/plain",
          sha256: "a".repeat(64),
          chunkSize: CHUNK_BYTES,
          totalChunks: 1,
        }),
      ),
    ).toBeNull();
  });

  it("frames binary chunks with a validated header", () => {
    const payload = new Uint8Array([1, 2, 3, 4]);
    const frame = encodeChunk({ transferId: "t1", conversationId: "c1", index: 3 }, payload);
    const decoded = decodeChunk(frame);
    expect(decoded?.header).toEqual({ transferId: "t1", conversationId: "c1", index: 3 });
    expect([...decoded!.payload]).toEqual([1, 2, 3, 4]);
    expect(decodeChunk(new Uint8Array([1, 2, 3]).buffer)).toBeNull();
    const bad = new Uint8Array(frame.slice(0));
    bad[0] = 0;
    expect(decodeChunk(bad.buffer)).toBeNull();
    expect(decodeChunk(encodeChunk({ transferId: "t", conversationId: "c", index: -1 }, payload))).toBeNull();
  });

  it("hashes bytes with SHA-256", async () => {
    expect(await sha256Hex(new Uint8Array())).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});