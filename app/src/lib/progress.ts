// File transfers report progress once per 16 KiB chunk. Each report makes the
// app rebuild its view and re-read the file list from IndexedDB, so a 25 MiB
// transfer would trigger ~1,600 refreshes per side. This gate lets through at
// most one progress refresh per interval; the last chunk always passes, and
// state changes (accept, fail, complete) bypass it entirely.

export const PROGRESS_EMIT_MS = 100;

export class ProgressThrottle {
  private last = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly now: () => number,
    private readonly intervalMs = PROGRESS_EMIT_MS,
  ) {}

  /** True when a progress refresh should go out now. `final` always passes. */
  ready(final = false): boolean {
    const t = this.now();
    if (!final && t - this.last < this.intervalMs) return false;
    this.last = t;
    return true;
  }
}

/**
 * Give queued tasks (text frames, acks, input) a turn between file chunks.
 * A MessageChannel message is a real task like setTimeout(0), but browsers
 * don't clamp it to 4 ms when chained, which would cap a 16 KiB-chunk
 * transfer at ~4 MiB/s.
 */
export function yieldTask(): Promise<void> {
  if (typeof MessageChannel === "undefined") {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

/**
 * Upper bound on one transfer's send rate. Handing SCTP chunks as fast as
 * the loop can run (~45 MiB/s on loopback) loses packets and stalls the
 * channel for seconds in retransmit backoff; a paced sender doesn't. Wi-Fi
 * links are usually slower than this cap, so it rarely binds there.
 */
export const SEND_RATE_BYTES_PER_S = 24 * 1024 * 1024;

/** Leaky-bucket pacer: how long to wait after each chunk to stay under the cap. */
export class SendPacer {
  private next = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly now: () => number,
    private readonly bytesPerSecond = SEND_RATE_BYTES_PER_S,
    /** Credit kept after a pause, so a drain wait isn't followed by a burst. */
    private readonly burstMs = 20,
  ) {}

  delayAfter(bytes: number): number {
    const t = this.now();
    this.next = Math.max(this.next, t - this.burstMs) + (bytes / this.bytesPerSecond) * 1000;
    return Math.max(0, this.next - t);
  }
}

/** Below this, a timer wait isn't worth it (browsers clamp chained timers to ~4 ms). */
export const PACE_MIN_SLEEP_MS = 4;

export async function sleep(ms: number): Promise<void> {
  if (typeof document === "undefined" || !document.hidden) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  // Browsers slow timers in a hidden tab to about one a second, which would
  // crawl a transfer. Wait with real tasks there instead.
  const until = performance.now() + ms;
  while (performance.now() < until) await yieldTask();
}

/** After sending `bytes`: sleep if the pacer says so, else just yield a turn. */
export function paceAfter(pacer: SendPacer, bytes: number, yieldTurn: () => Promise<void>): Promise<void> {
  const wait = pacer.delayAfter(bytes);
  return wait >= PACE_MIN_SLEEP_MS ? sleep(wait) : yieldTurn();
}
