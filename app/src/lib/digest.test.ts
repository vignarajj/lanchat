import { describe, expect, it } from "vitest";
import { SegmentDigest } from "./digest.ts";

const bytes = Uint8Array.from({ length: 1000 }, (_, i) => (i * 7 + 3) % 256);

async function digest(chunk: number, segment = 64, data = bytes): Promise<string> {
  const d = new SegmentDigest(segment);
  for (let i = 0; i < data.length; i += chunk) d.update(data.subarray(i, i + chunk));
  return d.hex();
}

describe("SegmentDigest", () => {
  it("gives the same result however the bytes are cut up", async () => {
    const whole = await digest(1000);
    expect(whole).toMatch(/^[a-f0-9]{64}$/);
    for (const chunk of [1, 63, 64, 65, 333]) expect(await digest(chunk)).toBe(whole);
  });

  it("changes when one byte changes", async () => {
    const other = bytes.slice();
    other[500]! ^= 1;
    expect(await digest(100, 64, other)).not.toBe(await digest(100));
  });

  it("handles no bytes at all", async () => {
    expect(await digest(10, 64, new Uint8Array(0))).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
  });

  it("keeps its own copy of what it is given", async () => {
    const reused = bytes.slice(0, 40);
    const d = new SegmentDigest(64);
    d.update(reused);
    reused.fill(0);
    expect(await d.hex()).toBe(await digest(40, 64, bytes.slice(0, 40)));
  });
});
