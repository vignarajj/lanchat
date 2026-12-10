import { describe, expect, it, vi } from "vitest";
import { ProgressThrottle, SendPacer, sleep } from "./progress.ts";

describe("ProgressThrottle", () => {
  it("lets one update through per interval and always passes the final one", () => {
    let t = 1_000;
    const gate = new ProgressThrottle(() => t, 100);
    expect(gate.ready()).toBe(true); // first tick
    t += 40;
    expect(gate.ready()).toBe(false);
    t += 40;
    expect(gate.ready()).toBe(false);
    expect(gate.ready(true)).toBe(true); // last chunk
    t += 99;
    expect(gate.ready()).toBe(false);
    t += 1;
    expect(gate.ready()).toBe(true);
  });

  it("cuts a burst of chunk ticks down to a handful of refreshes", () => {
    let t = 0;
    const gate = new ProgressThrottle(() => t, 100);
    let passed = 0;
    // 1,280 chunks (20 MiB) arriving over 800 ms.
    for (let i = 0; i < 1_280; i += 1) {
      t = (i * 800) / 1_280;
      if (gate.ready(i === 1_279)) passed += 1;
    }
    expect(passed).toBeLessThanOrEqual(10);
    expect(passed).toBeGreaterThanOrEqual(8);
  });
});

describe("SendPacer", () => {
  const MiB = 1024 * 1024;

  it("holds the average rate at the cap", () => {
    let t = 0;
    const pacer = new SendPacer(() => t, 16 * MiB, 20);
    // Send 16 MiB as 16 KiB chunks, honouring every wait.
    for (let i = 0; i < 1024; i += 1) t += pacer.delayAfter(16 * 1024);
    expect(t).toBeGreaterThan(950);
    expect(t).toBeLessThan(1_000);
  });

  it("allows no more than the burst credit after a pause", () => {
    let t = 0;
    const pacer = new SendPacer(() => t, 16 * MiB, 20);
    pacer.delayAfter(16 * 1024);
    t = 5_000; // a long drain wait
    // ~1 ms per 16 KiB chunk at 16 MiB/s: the first 20 chunks are free.
    const waits = Array.from({ length: 25 }, () => pacer.delayAfter(16 * 1024));
    expect(waits[18]).toBe(0);
    expect(waits[24]).toBeGreaterThan(3);
  });
});

describe("sleep", () => {
  it("does not rely on timers in a hidden tab", async () => {
    vi.stubGlobal("document", { hidden: true });
    vi.stubGlobal("setTimeout", () => {
      throw new Error("timers are slowed in a hidden tab");
    });
    const started = performance.now();
    await sleep(5);
    expect(performance.now() - started).toBeGreaterThanOrEqual(5);
    vi.unstubAllGlobals();
  });
});
