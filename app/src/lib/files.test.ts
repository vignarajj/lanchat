import { describe, expect, it } from "vitest";
import {
  FileTransferManager,
  TRANSFER_HIGH_WATER,
  type FileSource,
} from "./files.ts";
import { MemoryChatStorage } from "./storage-memory.ts";
import { SegmentDigest } from "./digest.ts";
import { MemoryFileStore } from "./file-store-memory.ts";
import type { FileRecord } from "./storage.ts";
import type { Profile } from "./profile.ts";
import { Messenger } from "./messaging.ts";
import {
  CHUNK_BYTES,
  MAX_FILE_BYTES,
  conversationIdFor,
  decodeFrame,
  encodeChunk,
  sha256Hex,
} from "./wire.ts";

const alice: Profile = { id: "alice", nick: "Alice", avatar: "", createdAt: 0, updatedAt: 0 };
const bob: Profile = { id: "bob", nick: "Bob", avatar: "", createdAt: 0, updatedAt: 0 };

class TestFile implements FileSource {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
  constructor(name: string, bytes: Uint8Array, type = "application/octet-stream") {
    this.name = name;
    this.bytes = bytes;
    this.type = type;
  }
  get size(): number {
    return this.bytes.length;
  }
  async arrayBuffer(): Promise<ArrayBuffer> {
    return this.bytes.slice().buffer;
  }
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> } {
    const part = this.bytes.slice(start, end);
    return { arrayBuffer: async () => part.buffer };
  }
}

function pattern(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) bytes[i] = (i * 31 + 7) % 256;
  return bytes;
}

async function waitFor(predicate: () => boolean, timeout = 3_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeout) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

interface Harness {
  a: FileTransferManager;
  b: FileTransferManager;
  sa: MemoryChatStorage;
  sb: MemoryChatStorage;
  convA: string;
  convB: string;
  sentA: (string | ArrayBuffer)[];
  sentB: (string | ArrayBuffer)[];
  binaryA: () => number;
  setBufferedA: (value: number) => void;
  releaseDrainA: () => void;
  onBinaryA: (fn: () => void) => void;
  expiries: number[];
}

function fileHarness(
  options: {
    stallMs?: number;
    maxMessageSize?: number;
    ttlA?: number;
    windowBytes?: number;
    ackBytes?: number;
    /** Receiver side. */
    store?: MemoryFileStore;
    memoryBytes?: number;
    maxReceiveBytes?: number;
    maxSendBytes?: number;
  } = {},
): Harness {
  const expiries: number[] = [];
  const sa = new MemoryChatStorage();
  const sb = new MemoryChatStorage();
  const sentA: (string | ArrayBuffer)[] = [];
  const sentB: (string | ArrayBuffer)[] = [];
  const convA = conversationIdFor(alice.id, bob.id);
  const convB = conversationIdFor(bob.id, alice.id);
  let bufferedA = 0;
  let drainA: (() => void) | null = null;
  let binaryCountA = 0;
  let binaryHook: (() => void) | null = null;
  let a!: FileTransferManager;
  let b!: FileTransferManager;

  a = new FileTransferManager({
    storage: sa,
    profile: alice,
    room: "ABC234",
    now: () => Date.now(),
    stallMs: options.stallMs ?? 150,
    windowBytes: options.windowBytes,
    ackBytes: options.ackBytes,
    memoryBytes: options.memoryBytes,
    maxSendBytes: options.maxSendBytes,
    yield: () => Promise.resolve(),
    peerForConversation: (id) => (id === convA ? "pB" : undefined),
    peerProfileId: (peerId) => (peerId === "pB" ? bob.id : undefined),
    ttlFor: () => options.ttlA,
    events: { onExpiry: (at) => expiries.push(at) },
    transport: {
      isOpen: (peerId) => peerId === "pB",
      send: (peerId, data) => {
        if (peerId !== "pB") return false;
        sentA.push(data);
        if (typeof data === "string") b.receive("pA", data);
        else {
          binaryCountA += 1;
          binaryHook?.();
          b.receive("pA", data);
        }
        return true;
      },
      bufferedAmount: () => bufferedA,
      waitForDrain: () => {
        if (bufferedA <= TRANSFER_HIGH_WATER / 2) return Promise.resolve();
        return new Promise<void>((resolve) => { drainA = resolve; });
      },
      maxMessageSize: () => options.maxMessageSize ?? 0,
    },
  });
  b = new FileTransferManager({
    storage: sb,
    profile: bob,
    room: "ABC234",
    now: () => Date.now(),
    stallMs: options.stallMs ?? 150,
    windowBytes: options.windowBytes,
    ackBytes: options.ackBytes,
    store: options.store,
    memoryBytes: options.memoryBytes,
    maxReceiveBytes: options.maxReceiveBytes,
    yield: () => Promise.resolve(),
    peerForConversation: (id) => (id === convB ? "pA" : undefined),
    peerProfileId: (peerId) => (peerId === "pA" ? alice.id : undefined),
    events: { onExpiry: (at) => expiries.push(at) },
    transport: {
      isOpen: (peerId) => peerId === "pA",
      send: (peerId, data) => {
        if (peerId !== "pA") return false;
        sentB.push(data);
        a.receive("pB", data);
        return true;
      },
      bufferedAmount: () => 0,
      waitForDrain: () => Promise.resolve(),
      maxMessageSize: () => options.maxMessageSize ?? 0,
    },
  });

  return {
    a,
    b,
    sa,
    sb,
    convA,
    convB,
    sentA,
    sentB,
    binaryA: () => binaryCountA,
    setBufferedA: (value) => { bufferedA = value; },
    releaseDrainA: () => {
      bufferedA = 0;
      const resolve = drainA;
      drainA = null;
      resolve?.();
    },
    onBinaryA: (fn) => { binaryHook = fn; },
    expiries,
  };
}

async function expectStoredBytes(storage: MemoryChatStorage, id: string, expected: Uint8Array): Promise<void> {
  const record = await storage.getFile(id);
  expect(record?.state).toBe("complete");
  expect(record?.blob).toBeDefined();
  const actual = new Uint8Array(await record!.blob!.arrayBuffer());
  expect(actual.length).toBe(expected.length);
  expect(await sha256Hex(actual)).toBe(await sha256Hex(expected));
}

describe("FileTransferManager", () => {
  it("ignores chat, group and status frames without raising notices", () => {
    const notices: string[] = [];
    const m = new FileTransferManager({
      storage: new MemoryChatStorage(),
      profile: alice,
      room: "ABC234",
      peerForConversation: () => "pB",
      peerProfileId: (peerId) => (peerId === "pB" ? bob.id : undefined),
      transport: {
        isOpen: () => true,
        send: () => true,
        bufferedAmount: () => 0,
        waitForDrain: () => Promise.resolve(),
        maxMessageSize: () => 0,
      },
      events: { onNotice: (text) => notices.push(text) },
    });
    const base = { v: 1, room: "ABC234", sender: bob.id, ts: 1 };
    m.receive("pB", JSON.stringify({ ...base, kind: "status-request", id: "s1", conversationId: "", via: bob.id }));
    m.receive("pB", JSON.stringify({
      ...base, kind: "group-file-cancel", id: "t1", conversationId: "grp:x", via: bob.id,
      authorId: bob.id, recipientId: alice.id, reason: "x",
    }));
    m.receive("pB", JSON.stringify({ ...base, kind: "typing", id: "y1", conversationId: "dm", typing: true }));
    expect(notices).toEqual([]);
  });

  it("sends no bytes before consent", async () => {
    const h = fileHarness();
    const source = new TestFile("hello.txt", pattern(1000), "text/plain");
    const record = await h.a.sendFile(h.convA, "pB", source);
    await waitFor(() => h.b.record(record.id)?.state === "waiting");
    expect(h.binaryA()).toBe(0);
    expect(h.b.record(record.id)).toMatchObject({ name: "hello.txt", size: 1000, state: "waiting" });
  });

  it("transfers 0-byte and 1-byte files exactly", async () => {
    for (const size of [0, 1]) {
      const h = fileHarness();
      const bytes = pattern(size);
      const record = await h.a.sendFile(h.convA, "pB", new TestFile(`f-${size}`, bytes));
      await waitFor(() => h.b.record(record.id)?.state === "waiting");
      await h.b.accept(record.id);
      await waitFor(() => h.b.record(record.id)?.state === "complete");
      await waitFor(() => h.a.record(record.id)?.state === "complete");
      await expectStoredBytes(h.sb, record.id, bytes);
    }
  });

  it("marks files in a disappearing chat and restarts their countdown at completion", async () => {
    const plain = fileHarness();
    const kept = await plain.a.sendFile(plain.convA, "pB", new TestFile("kept.txt", pattern(3)));
    await waitFor(() => plain.b.record(kept.id)?.state === "waiting");
    expect(plain.b.record(kept.id)?.ttl).toBeUndefined();
    expect(plain.expiries).toEqual([]);

    const h = fileHarness({ ttlA: 300_000 });
    const started = Date.now();
    const record = await h.a.sendFile(h.convA, "pB", new TestFile("secret.txt", pattern(5)));
    const offer = h.sentA.map((d) => (typeof d === "string" ? decodeFrame(d) : null)).find((f) => f?.kind === "file-offer");
    expect(offer).toMatchObject({ ttl: 300_000 });
    expect(record.ttl).toBe(300_000);
    expect(record.expiresAt).toBeGreaterThanOrEqual(started + 300_000);
    await waitFor(() => h.b.record(record.id)?.state === "waiting");
    expect(h.b.record(record.id)?.ttl).toBe(300_000);
    await new Promise((r) => setTimeout(r, 20));
    await h.b.accept(record.id);
    await waitFor(() => h.a.record(record.id)?.state === "complete");
    const stored = await h.sb.getFile(record.id);
    // Both copies count down from completion, which is later than the offer.
    expect(stored?.expiresAt).toBeGreaterThan(record.createdAt + 300_000);
    await waitFor(() => h.sa.files.get(record.id)?.expiresAt === h.a.record(record.id)?.expiresAt);
    expect(h.a.record(record.id)?.expiresAt).toBeGreaterThan(record.createdAt + 300_000);
    expect(h.expiries.length).toBe(4); // offer and completion, on each side
  });

  it("transfers chunk-boundary and 25 MiB files with matching integrity", async () => {
    for (const size of [CHUNK_BYTES * 2, MAX_FILE_BYTES]) {
      const h = fileHarness();
      const bytes = pattern(size);
      const record = await h.a.sendFile(h.convA, "pB", new TestFile(`size-${size}`, bytes));
      await waitFor(() => h.b.record(record.id)?.state === "waiting");
      await h.b.accept(record.id);
      await waitFor(() => h.b.record(record.id)?.state === "complete", 15_000);
      await waitFor(() => h.a.record(record.id)?.state === "complete", 15_000);
      await expectStoredBytes(h.sb, record.id, bytes);
      expect(h.a.record(record.id)?.sha256).toBe(h.b.record(record.id)?.sha256);
    }
  }, 20_000);

  it("declines without transferring bytes and releases the single slots", async () => {
    const h = fileHarness();
    const record = await h.a.sendFile(h.convA, "pB", new TestFile("no.txt", pattern(10)));
    await waitFor(() => h.b.record(record.id)?.state === "waiting");
    await h.b.decline(record.id);
    await waitFor(() => h.a.record(record.id)?.state === "declined");
    expect(h.b.record(record.id)?.state).toBe("declined");
    expect(h.binaryA()).toBe(0);
    expect(h.a.activeOutgoingId).toBeNull();
    expect(h.b.activeIncomingId).toBeNull();
  });

  it("rejects oversized declarations before an offer is sent", async () => {
    const h = fileHarness();
    const oversized: FileSource = {
      name: "huge.bin",
      size: MAX_FILE_BYTES + 1,
      type: "application/octet-stream",
      arrayBuffer: async () => new ArrayBuffer(0),
      slice: () => ({ arrayBuffer: async () => new ArrayBuffer(0) }),
    };
    await expect(h.a.sendFile(h.convA, "pB", oversized)).rejects.toThrow("25.0 MiB");
    expect(h.sentA.length).toBe(0);
  });

  it("rejects out-of-order and malformed chunks and unblocks the sender", async () => {
    const h = fileHarness({ stallMs: 5_000 });
    h.onBinaryA(() => h.setBufferedA(TRANSFER_HIGH_WATER + 1));
    const record = await h.a.sendFile(h.convA, "pB", new TestFile("many.bin", pattern(40_000)));
    await waitFor(() => h.b.record(record.id)?.state === "waiting");
    await h.b.accept(record.id);
    await waitFor(() => h.binaryA() === 1);

    h.b.receive(
      "pA",
      encodeChunk({ transferId: record.id, conversationId: h.convB, index: 2 }, new Uint8Array(10)),
    );
    await waitFor(() => h.b.record(record.id)?.state === "failed");
    await waitFor(() => h.a.record(record.id)?.state === "failed");
    expect(h.b.record(record.id)?.error).toBe("out-of-order chunk");
    expect(h.a.record(record.id)?.error).toBe("out-of-order chunk");

    h.releaseDrainA();
  });

  it("treats a repeated offer id as busy instead of corrupting state", async () => {
    const h = fileHarness();
    const record = await h.a.sendFile(h.convA, "pB", new TestFile("dup.txt", pattern(5)));
    await waitFor(() => h.b.record(record.id)?.state === "waiting");
    const offer = h.sentA.find((frame) => typeof frame === "string" && decodeFrame(frame)?.kind === "file-offer")!;
    h.b.receive("pA", offer as string);
    await waitFor(() => h.a.record(record.id)?.state === "declined");
    expect(h.b.record(record.id)?.state).toBe("waiting");
    await h.b.decline(record.id);
  });

  it("cancels from the sender before consent with zero file bytes", async () => {
    const h = fileHarness();
    const record = await h.a.sendFile(h.convA, "pB", new TestFile("cancel.txt", pattern(5000)));
    await waitFor(() => h.b.record(record.id)?.state === "waiting");
    await h.a.cancel(record.id);
    await waitFor(() => h.b.record(record.id)?.state === "cancelled");
    expect(h.a.record(record.id)?.state).toBe("cancelled");
    expect(h.binaryA()).toBe(0);
    expect(h.a.activeOutgoingId).toBeNull();
    expect(h.b.activeIncomingId).toBeNull();
  });

  it("cancels mid-transfer from the receiver and drops partial data", async () => {
    const h = fileHarness({ stallMs: 5_000 });
    h.onBinaryA(() => h.setBufferedA(TRANSFER_HIGH_WATER + 1));
    const record = await h.a.sendFile(h.convA, "pB", new TestFile("big.bin", pattern(200_000)));
    await waitFor(() => h.b.record(record.id)?.state === "waiting");
    await h.b.accept(record.id);
    await waitFor(() => h.binaryA() === 1);
    await h.b.cancel(record.id);
    await waitFor(() => h.a.record(record.id)?.state === "cancelled");
    expect(h.b.record(record.id)?.state).toBe("cancelled");
    expect(h.b.record(record.id)?.progress).toBeLessThan(200_000);
    h.releaseDrainA();
    const stored = await h.sb.getFile(record.id);
    expect(stored?.blob).toBeUndefined();
  });

  it("marks both sides interrupted on disconnect", async () => {
    const h = fileHarness({ stallMs: 5_000 });
    h.onBinaryA(() => h.setBufferedA(TRANSFER_HIGH_WATER + 1));
    const record = await h.a.sendFile(h.convA, "pB", new TestFile("drop.bin", pattern(100_000)));
    await waitFor(() => h.b.record(record.id)?.state === "waiting");
    await h.b.accept(record.id);
    await waitFor(() => h.binaryA() === 1);
    h.a.handlePeerClose("pB");
    h.b.handlePeerClose("pA");
    await waitFor(() => h.a.record(record.id)?.state === "interrupted");
    await waitFor(() => h.b.record(record.id)?.state === "interrupted");
    h.releaseDrainA();
  });

  it("interrupts an 8 MiB transfer after 100 chunks and verifies the retried file", async () => {
    const h = fileHarness({ stallMs: 5_000 });
    const bytes = pattern(8 * 1024 * 1024);
    h.onBinaryA(() => {
      if (h.binaryA() === 100) h.setBufferedA(TRANSFER_HIGH_WATER + 1);
    });
    const first = await h.a.sendFile(h.convA, "pB", new TestFile("retry.bin", bytes));
    await waitFor(() => h.b.record(first.id)?.state === "waiting");
    await h.b.accept(first.id);
    await waitFor(() => h.binaryA() === 100);
    h.a.handlePeerClose("pB");
    h.b.handlePeerClose("pA");
    await waitFor(() => h.a.record(first.id)?.state === "interrupted" && h.b.record(first.id)?.state === "interrupted");
    h.releaseDrainA();
    expect((await h.sb.getFile(first.id))?.blob).toBeUndefined();

    const retry = await h.a.retry(first.id);
    expect(retry).toBeDefined();
    expect(retry!.id).not.toBe(first.id);
    await waitFor(() => h.b.record(retry!.id)?.state === "waiting");
    await h.b.accept(retry!.id);
    await waitFor(() => h.a.record(retry!.id)?.state === "complete", 10_000);
    await expectStoredBytes(h.sb, retry!.id, bytes);
  }, 20_000);

  it("withholds completion when the receiver cannot persist the blob", async () => {
    // This test injects a storage failure. Keep the network timer outside the assertion window.
    const h = fileHarness({ stallMs: 5_000 });
    h.sb.failNextMatching("putFile", (file: FileRecord) => file.state === "complete");
    const bytes = pattern(5000);
    const record = await h.a.sendFile(h.convA, "pB", new TestFile("quota.bin", bytes));
    await waitFor(() => h.b.record(record.id)?.state === "waiting");
    await h.b.accept(record.id);
    await waitFor(() => h.b.record(record.id)?.state === "failed");
    await waitFor(() => h.a.record(record.id)?.state === "failed");
    expect(h.b.record(record.id)?.error).toBe("storage");
    expect(h.a.record(record.id)?.error).toBe("storage");
    expect((await h.sb.getFile(record.id))?.blob).toBeUndefined();
  });

  it("retries from zero with a fresh transfer id", async () => {
    const h = fileHarness();
    const bytes = pattern(3000);
    const first = await h.a.sendFile(h.convA, "pB", new TestFile("retry.bin", bytes));
    await waitFor(() => h.b.record(first.id)?.state === "waiting");
    await h.b.decline(first.id);
    await waitFor(() => h.a.record(first.id)?.state === "declined");

    const second = await h.a.retry(first.id);
    expect(second).toBeDefined();
    expect(second!.id).not.toBe(first.id);
    await waitFor(() => h.b.record(second!.id)?.state === "waiting");
    await h.b.accept(second!.id);
    await waitFor(() => h.b.record(second!.id)?.state === "complete");
    await expectStoredBytes(h.sb, second!.id, bytes);
  });

  it("writes a large file to disk and keeps no copy in the chat on either side", async () => {
    const store = new MemoryFileStore();
    const h = fileHarness({ store, memoryBytes: 1024, maxSendBytes: 1 << 30, maxReceiveBytes: 1 << 30 });
    const bytes = pattern(100_000);
    const source = new TestFile("large.bin", bytes);
    const record = await h.a.sendFile(h.convA, "pB", source, new Blob([bytes.slice()]));
    await waitFor(() => h.b.record(record.id)?.state === "waiting");
    await h.b.accept(record.id);
    await waitFor(() => h.a.record(record.id)?.state === "complete");
    const received = await h.sb.getFile(record.id);
    expect(received).toMatchObject({ state: "complete", onDisk: true });
    expect(received?.blob).toBeUndefined();
    expect(h.a.record(record.id)?.blob).toBeUndefined();
    const onDisk = new Uint8Array(await (await store.get(record.id))!.arrayBuffer());
    expect(await sha256Hex(onDisk)).toBe(await sha256Hex(bytes));
  });

  it("leaves nothing on disk when a large transfer is cancelled", async () => {
    const store = new MemoryFileStore();
    const h = fileHarness({ store, memoryBytes: 1024, stallMs: 5_000 });
    h.onBinaryA(() => h.setBufferedA(TRANSFER_HIGH_WATER + 1));
    const record = await h.a.sendFile(h.convA, "pB", new TestFile("stop.bin", pattern(100_000)));
    await waitFor(() => h.b.record(record.id)?.state === "waiting");
    await h.b.accept(record.id);
    await waitFor(() => h.binaryA() === 1);
    expect(h.b.transferring).toBe(true);
    await h.b.cancel(record.id);
    await waitFor(() => store.files.size === 0);
    expect(h.b.transferring).toBe(false);
    h.releaseDrainA();
  });

  it("follows a limit changed while open, on the sending and the receiving side", async () => {
    const file = new TestFile("big.bin", pattern(1000));
    const sender = fileHarness();
    sender.a.setLimits(500, 500);
    await expect(sender.a.sendFile(sender.convA, "pB", file)).rejects.toThrow("limit");
    expect(sender.sentA.length).toBe(0);

    const receiver = fileHarness();
    receiver.b.setLimits(500, 500);
    const record = await receiver.a.sendFile(receiver.convA, "pB", file);
    await waitFor(() => receiver.a.record(record.id)?.state === "declined");
    expect(receiver.a.record(record.id)?.error).toContain("too large");
    expect(receiver.binaryA()).toBe(0);
  });

  it("refuses, without asking, what this device cannot take", async () => {
    for (const [options, reason] of [
      [{ maxReceiveBytes: 500 }, "too large"],
      [{ store: Object.assign(new MemoryFileStore(), { free: 500 }), memoryBytes: 100 }, "not enough space"],
    ] as const) {
      const h = fileHarness(options);
      const record = await h.a.sendFile(h.convA, "pB", new TestFile("big.bin", pattern(1000)));
      await waitFor(() => h.a.record(record.id)?.state === "declined");
      expect(h.a.record(record.id)?.error).toContain(reason);
      expect(h.b.record(record.id)).toBeUndefined();
      expect(h.binaryA()).toBe(0);
    }
  });

  it("stays within the window and finishes when the receiver reports progress", async () => {
    const h = fileHarness({ stallMs: 5_000, windowBytes: 64 * 1024, ackBytes: 32 * 1024 });
    const bytes = pattern(200 * 1024);
    const record = await h.a.sendFile(h.convA, "pB", new TestFile("paced.bin", bytes));
    await waitFor(() => h.b.record(record.id)?.state === "waiting");
    await h.b.accept(record.id);
    await waitFor(() => h.a.record(record.id)?.state === "complete", 10_000);
    await expectStoredBytes(h.sb, record.id, bytes);
    const reports = h.sentB.filter((d) => typeof d === "string" && decodeFrame(d)?.kind === "file-progress");
    expect(reports.length).toBeGreaterThanOrEqual(5);
  });

  it("gives up when the receiver stops reporting progress", async () => {
    const h = fileHarness({ stallMs: 60, windowBytes: 32 * 1024, ackBytes: 1024 * 1024 });
    const record = await h.a.sendFile(h.convA, "pB", new TestFile("quiet.bin", pattern(200 * 1024)));
    await waitFor(() => h.b.record(record.id)?.state === "waiting");
    await h.b.accept(record.id);
    await waitFor(() => h.a.record(record.id)?.state === "failed");
    expect(h.a.record(record.id)?.error).toBe("stalled");
    expect(h.binaryA()).toBeLessThanOrEqual(3);
  });

  it("fails a transfer whose bytes were changed on the way", async () => {
    const h = fileHarness({ stallMs: 5_000 });
    const bytes = pattern(1000);
    const source = new TestFile("tampered.bin", bytes);
    const record = await h.a.sendFile(h.convA, "pB", source);
    await waitFor(() => h.b.record(record.id)?.state === "waiting");
    h.onBinaryA(() => {
      throw new Error("held");
    });
    await h.b.accept(record.id);
    await waitFor(() => h.a.record(record.id)?.state === "failed");
    // Deliver different bytes of the right length, then the true digest.
    h.b.receive("pA", encodeChunk({ transferId: record.id, conversationId: h.convB, index: 0 }, pattern(1000).reverse()));
    const digest = new SegmentDigest();
    digest.update(bytes);
    h.b.receive("pA", JSON.stringify({
      v: 1, kind: "file-end", room: "ABC234", sender: alice.id, id: record.id, ts: 1,
      conversationId: h.convB, totalBytes: 1000, totalChunks: 1, sha256: await digest.hex(),
    }));
    await waitFor(() => h.b.record(record.id)?.state === "failed");
    expect(h.b.record(record.id)?.error).toBe("integrity check failed");
  });

  it("keeps chat responsive and sender buffers bounded during a transfer", async () => {
    const h = fileHarness({ stallMs: 5_000 });
    h.onBinaryA(() => {
      h.setBufferedA(TRANSFER_HIGH_WATER + 1);
      h.onBinaryA(() => {}); // block only the first chunk
    });

    // Independent messenger path sharing the same peers.
    let ma!: Messenger;
    let mb!: Messenger;
    ma = new Messenger({
      storage: h.sa,
      profile: alice,
      room: "ABC234",
      ackTimeoutMs: 500,
      transport: {
        isOpen: (peerId) => peerId === "pB",
        send: (peerId, data) => {
          if (peerId !== "pB") return false;
          mb.receive("pA", data);
          return true;
        },
      },
    });
    mb = new Messenger({
      storage: h.sb,
      profile: bob,
      room: "ABC234",
      ackTimeoutMs: 500,
      transport: {
        isOpen: (peerId) => peerId === "pA",
        send: (peerId, data) => {
          if (peerId !== "pA") return false;
          ma.receive("pB", data);
          return true;
        },
      },
    });
    ma.announce("pB");
    mb.announce("pA");
    await ma.openDirect(bob.id, bob.nick);
    await mb.openDirect(alice.id, alice.nick);

    const record = await h.a.sendFile(h.convA, "pB", new TestFile("slow.bin", pattern(300_000)));
    await waitFor(() => h.b.record(record.id)?.state === "waiting");
    await h.b.accept(record.id);
    await waitFor(() => h.binaryA() === 1);
    expect(h.binaryA()).toBe(1); // backpressure holds the queue at one chunk

    const chat = await ma.sendText(h.convA, "ping during transfer");
    await waitFor(() => ma.getMessages(h.convA).find((m) => m.id === chat.id)?.state === "delivered");
    expect(h.a.record(record.id)?.state).not.toBe("complete");
    expect(h.binaryA()).toBe(1);

    h.releaseDrainA();
    await waitFor(() => h.b.record(record.id)?.state === "complete", 10_000);
    await waitFor(() => h.a.record(record.id)?.state === "complete", 10_000);
    expect(h.binaryA()).toBeGreaterThan(1);
  }, 15_000);
});
