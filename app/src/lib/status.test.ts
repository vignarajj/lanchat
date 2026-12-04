import { describe, expect, it } from "vitest";
import { StatusManager, validCaption } from "./status.ts";
import { MemoryChatStorage } from "./storage-memory.ts";
import type { Profile } from "./profile.ts";
import {
  CHUNK_BYTES,
  STATUS_CLOCK_SKEW_MS,
  STATUS_TTL_MS,
  encodeChunk,
  encodeFrame,
  expectedChunks,
  sha256Hex,
  type StatusOfferFrame,
} from "./wire.ts";

const alice: Profile = { id: "alice", nick: "Alice", avatar: "🦊", createdAt: 0, updatedAt: 0 };
const bob: Profile = { id: "bob", nick: "Bob", avatar: "", createdAt: 0, updatedAt: 0 };

async function waitFor(predicate: () => boolean, timeout = 2_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeout) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

function fakeCompressor(bytes: Uint8Array) {
  return async () => ({
    blob: new Blob([Uint8Array.from(bytes).buffer]),
    mime: "image/jpeg" as const,
    width: 2,
    height: 2,
  });
}

function pair(options: { now?: () => number; peersA?: string[] } = {}) {
  const sa = new MemoryChatStorage();
  const sb = new MemoryChatStorage();
  const now = options.now ?? (() => Date.now());
  const peersA = options.peersA ?? [bob.id];
  let a!: StatusManager;
  let b!: StatusManager;
  const transportA = {
    isOpen: () => true,
    send: (_peerId: string, data: string | ArrayBuffer) => {
      b.receive("pA", data);
      return true;
    },
    bufferedAmount: () => 0,
    waitForDrain: () => Promise.resolve(),
    maxMessageSize: () => 0,
    peerIdForProfile: (profileId: string) => (profileId === bob.id ? "pB" : undefined),
    peerProfileId: (peerId: string) => (peerId === "pB" ? bob.id : undefined),
    peerInfo: () => ({ nick: bob.nick, avatar: bob.avatar }),
  };
  const transportB = {
    isOpen: () => true,
    send: (_peerId: string, data: string | ArrayBuffer) => {
      a.receive("pB", data);
      return true;
    },
    bufferedAmount: () => 0,
    waitForDrain: () => Promise.resolve(),
    maxMessageSize: () => 0,
    peerIdForProfile: (profileId: string) => (profileId === alice.id ? "pA" : undefined),
    peerProfileId: (peerId: string) => (peerId === "pA" ? alice.id : undefined),
    peerInfo: () => ({ nick: alice.nick, avatar: alice.avatar }),
  };
  a = new StatusManager({
    storage: sa,
    profile: alice,
    room: "ABC234",
    transport: transportA,
    peers: () => peersA,
    now,
    compress: fakeCompressor(new Uint8Array([1, 2, 3, 4])),
  });
  b = new StatusManager({
    storage: sb,
    profile: bob,
    room: "ABC234",
    transport: transportB,
    peers: () => [alice.id],
    now,
    compress: fakeCompressor(new Uint8Array([5, 6, 7])),
  });
  return { a, b, sa, sb, setPeersA: (ids: string[]) => peersA.splice(0, peersA.length, ...ids) };
}

async function offerFor(
  bytes: Uint8Array,
  overrides: Partial<StatusOfferFrame> = {},
): Promise<{ offer: StatusOfferFrame; chunks: ArrayBuffer[] }> {
  const sha256 = await sha256Hex(bytes);
  const chunkSize = CHUNK_BYTES;
  const totalChunks = expectedChunks(bytes.length, chunkSize);
  const offer: StatusOfferFrame = {
    v: 1,
    kind: "status-offer",
    room: "ABC234",
    conversationId: "",
    sender: alice.id,
    via: alice.id,
    id: "status-1",
    ts: 1_000,
    authorId: alice.id,
    authorNick: alice.nick,
    authorAvatar: alice.avatar,
    caption: "hi",
    mime: "image/jpeg",
    width: 2,
    height: 2,
    size: bytes.length,
    chunkSize,
    totalChunks,
    sha256,
    publishedAt: 1_000,
    expiresAt: 1_000 + STATUS_TTL_MS,
    ...overrides,
  };
  const chunks: ArrayBuffer[] = [];
  for (let i = 0; i < totalChunks; i++) {
    chunks.push(
      encodeChunk(
        { transferId: offer.id, conversationId: "status", index: i },
        bytes.subarray(i * chunkSize, Math.min(bytes.length, (i + 1) * chunkSize)),
      ),
    );
  }
  return { offer, chunks };
}

describe("StatusManager", () => {
  it("validates captions", () => {
    expect(validCaption("")).toBe(true);
    expect(validCaption("x".repeat(120))).toBe(true);
    expect(validCaption("x".repeat(121))).toBe(false);
  });

  it("publishes to connected room peers and replaces the previous post", async () => {
    const { a, b } = pair();
    const first = await a.publish(new File([new Uint8Array([1])], "a.jpg", { type: "image/jpeg" }), "one");
    await waitFor(() => b.get(alice.id)?.id === first.id);
    const second = await a.publish(new File([new Uint8Array([2])], "b.jpg", { type: "image/jpeg" }), "two");
    await waitFor(() => b.get(alice.id)?.id === second.id);
    expect(b.list().filter((s) => s.authorId === alice.id).length).toBe(1);
    expect(b.get(alice.id)?.caption).toBe("two");
  });

  it("expires statuses at the 24-hour boundary and cleans blobs", async () => {
    let now = 1_000_000;
    const { a, b, sb } = pair({ now: () => now });
    await a.publish(new File([new Uint8Array([1])], "a.jpg", { type: "image/jpeg" }), "");
    await waitFor(() => b.get(alice.id) !== undefined);
    now += STATUS_TTL_MS - 1;
    expect(b.get(alice.id)).toBeDefined();
    now += 1;
    expect(b.get(alice.id)).toBeUndefined();
    await b.cleanupExpired();
    expect(await sb.getStatus(alice.id)).toBeUndefined();
  });

  it("rejects future-dated and implausibly long-lived statuses", async () => {
    const { b } = pair({ now: () => 10_000 });
    const bytes = new Uint8Array([1, 2, 3]);
    const future = await offerFor(bytes, {
      publishedAt: 10_000 + STATUS_CLOCK_SKEW_MS + 1,
      expiresAt: 10_000 + STATUS_CLOCK_SKEW_MS + 1 + STATUS_TTL_MS,
    });
    b.receive("pA", encodeFrame(future.offer));
    for (const chunk of future.chunks) b.receive("pA", chunk);
    b.receive(
      "pA",
      encodeFrame({
        v: 1,
        kind: "status-end",
        room: "ABC234",
        conversationId: "",
        sender: alice.id,
        via: alice.id,
        id: future.offer.id,
        ts: 1,
        authorId: alice.id,
        sha256: future.offer.sha256,
        totalBytes: future.offer.size,
        totalChunks: future.offer.totalChunks,
      }),
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(b.get(alice.id)).toBeUndefined();

    const longLived = await offerFor(bytes, {
      id: "status-2",
      publishedAt: 10_000,
      expiresAt: 10_000 + STATUS_TTL_MS + STATUS_CLOCK_SKEW_MS + 1,
    });
    b.receive("pA", encodeFrame(longLived.offer));
    for (const chunk of longLived.chunks) b.receive("pA", chunk);
    b.receive(
      "pA",
      encodeFrame({
        v: 1,
        kind: "status-end",
        room: "ABC234",
        conversationId: "",
        sender: alice.id,
        via: alice.id,
        id: longLived.offer.id,
        ts: 1,
        authorId: alice.id,
        sha256: longLived.offer.sha256,
        totalBytes: longLived.offer.size,
        totalChunks: longLived.offer.totalChunks,
      }),
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(b.get(alice.id)).toBeUndefined();
  });

  it("serves late joiners only while the author is online", async () => {
    const { a, b, setPeersA } = pair({ peersA: [] });
    const status = await a.publish(new File([new Uint8Array([1])], "a.jpg", { type: "image/jpeg" }), "late");
    expect(b.get(alice.id)).toBeUndefined();
    setPeersA([bob.id]);
    b.requestFrom(alice.id);
    await waitFor(() => b.get(alice.id)?.id === status.id);
  });

  it("does not leak statuses across rooms", async () => {
    const { a, b, sb } = pair();
    b.room = "OTHER";
    await a.publish(new File([new Uint8Array([1])], "a.jpg", { type: "image/jpeg" }), "room A");
    await new Promise((r) => setTimeout(r, 20));
    expect(b.list("OTHER")).toEqual([]);
    expect(await sb.listStatuses()).toEqual([]);
  });

  it("drops tampered media and storage failures", async () => {
    const { b, sb } = pair({ now: () => 1_000 });
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const { offer, chunks } = await offerFor(bytes);
    b.receive("pA", encodeFrame(offer));
    for (const chunk of chunks) b.receive("pA", chunk);
    b.receive(
      "pA",
      encodeFrame({
        v: 1,
        kind: "status-end",
        room: "ABC234",
        conversationId: "",
        sender: alice.id,
        via: alice.id,
        id: offer.id,
        ts: 1,
        authorId: alice.id,
        sha256: "f".repeat(64),
        totalBytes: offer.size,
        totalChunks: offer.totalChunks,
      }),
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(b.get(alice.id)).toBeUndefined();

    sb.failNext("putStatus");
    const good = await offerFor(bytes, { id: "status-good" });
    b.receive("pA", encodeFrame(good.offer));
    for (const chunk of good.chunks) b.receive("pA", chunk);
    b.receive(
      "pA",
      encodeFrame({
        v: 1,
        kind: "status-end",
        room: "ABC234",
        conversationId: "",
        sender: alice.id,
        via: alice.id,
        id: good.offer.id,
        ts: 1,
        authorId: alice.id,
        sha256: good.offer.sha256,
        totalBytes: good.offer.size,
        totalChunks: good.offer.totalChunks,
      }),
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(b.get(alice.id)).toBeUndefined();
  });

  it("purges expired records on startup", async () => {
    const storage = new MemoryChatStorage();
    await storage.putStatus({
      id: "old",
      authorId: "old-peer",
      authorNick: "Old",
      authorAvatar: "",
      room: "ABC234",
      caption: "",
      mime: "image/jpeg",
      width: 2,
      height: 2,
      size: 1,
      sha256: "a".repeat(64),
      blob: new Blob([new Uint8Array([1])]),
      publishedAt: 0,
      expiresAt: 1,
      receivedAt: 0,
    });
    const manager = new StatusManager({
      storage,
      profile: alice,
      room: "ABC234",
      transport: {
        isOpen: () => false,
        send: () => false,
        bufferedAmount: () => 0,
        waitForDrain: () => Promise.resolve(),
        maxMessageSize: () => 0,
        peerIdForProfile: () => undefined,
        peerProfileId: () => undefined,
        peerInfo: () => undefined,
      },
      peers: () => [],
      now: () => 10,
    });
    await manager.init();
    expect(await storage.getStatus("old-peer")).toBeUndefined();
    manager.dispose();
  });

  it("excludes statuses from JSON export", async () => {
    const { a, sa } = pair();
    await a.publish(new File([new Uint8Array([1])], "a.jpg", { type: "image/jpeg" }), "");
    const exported = await sa.exportData();
    expect("statuses" in exported).toBe(false);
    expect(JSON.stringify(exported)).not.toContain("status-1");
  });
});