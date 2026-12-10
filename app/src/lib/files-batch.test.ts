import { describe, expect, it } from "vitest";
import { FileTransferManager, type FileSource } from "./files.ts";
import { MemoryChatStorage } from "./storage-memory.ts";
import type { Profile } from "./profile.ts";
import { conversationIdFor } from "./wire.ts";

const person = (id: string): Profile => ({ id, nick: id, avatar: "", createdAt: 0, updatedAt: 0 });

function source(name: string, size: number): FileSource {
  const bytes = Uint8Array.from({ length: size }, (_, i) => (i * 13 + name.length) % 256);
  return {
    name,
    size,
    type: "application/octet-stream",
    arrayBuffer: async () => bytes.slice().buffer,
    slice: (start, end) => {
      const part = bytes.slice(start, end);
      return { arrayBuffer: async () => part.buffer };
    },
  };
}

async function waitFor(predicate: () => boolean): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 3_000) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

/** Managers named by their profile id, wired to each other directly. */
function network(names: string[], options: Record<string, { maxReceiveBytes?: number }> = {}) {
  const managers = new Map<string, FileTransferManager>();
  const frames: { from: string; data: string }[] = [];
  const asked: string[] = [];
  for (const name of names) {
    managers.set(
      name,
      new FileTransferManager({
        storage: new MemoryChatStorage(),
        profile: person(name),
        room: "ABC234",
        stallMs: 500,
        yield: () => Promise.resolve(),
        peerForConversation: () => undefined,
        peerProfileId: (peerId) => peerId,
        maxReceiveBytes: options[name]?.maxReceiveBytes,
        events: { onOffer: (file) => asked.push(file.name) },
        transport: {
          isOpen: (peerId) => managers.has(peerId),
          send: (peerId, data) => {
            if (typeof data === "string") frames.push({ from: name, data });
            managers.get(peerId)?.receive(name, data);
            return managers.has(peerId);
          },
          bufferedAmount: () => 0,
          waitForDrain: () => Promise.resolve(),
          maxMessageSize: () => 0,
        },
      }),
    );
  }
  return { get: (name: string) => managers.get(name)!, frames, asked };
}

const toBob = conversationIdFor("alice", "bob");
const send = (net: ReturnType<typeof network>, names: [string, number][], to = "bob") =>
  net.get("alice").sendBatch(
    conversationIdFor("alice", to),
    to,
    names.map(([name, size]) => ({ source: source(name, size) })),
  );

describe("sending several files", () => {
  it("asks once and then takes every file named", async () => {
    const net = network(["alice", "bob"]);
    const records = await send(net, [["a.txt", 10], ["b.txt", 40_000], ["c.txt", 0]]);
    const bob = net.get("bob");
    await waitFor(() => bob.pendingBatches.length === 1);
    expect(bob.pendingBatches[0]!.files.map((f) => f.name)).toEqual(["a.txt", "b.txt", "c.txt"]);
    expect(bob.record(records[0]!.id)).toBeUndefined();
    bob.acceptBatch(bob.pendingBatches[0]!.id);
    await waitFor(() => records.every((r) => net.get("alice").record(r.id)?.state === "complete"));
    expect(records.map((r) => bob.record(r.id)?.state)).toEqual(["complete", "complete", "complete"]);
    expect(net.asked).toEqual([]);
    expect(bob.pendingBatches).toEqual([]);
  });

  it("sends nothing when the batch is declined", async () => {
    const net = network(["alice", "bob"]);
    const records = await send(net, [["a", 10], ["b", 10]]);
    const bob = net.get("bob");
    await waitFor(() => bob.pendingBatches.length === 1);
    bob.declineBatch(bob.pendingBatches[0]!.id);
    expect(records.map((r) => net.get("alice").record(r.id)?.state)).toEqual(["declined", "declined"]);
    expect(net.frames.some((f) => f.data.includes('"file-offer"'))).toBe(false);
  });

  it("lists what cannot be taken and sends only the rest", async () => {
    const net = network(["alice", "bob"], { bob: { maxReceiveBytes: 500 } });
    const records = await send(net, [["small", 100], ["huge", 1000]]);
    const bob = net.get("bob");
    await waitFor(() => bob.pendingBatches.length === 1);
    expect(bob.pendingBatches[0]!.refused).toMatchObject([{ name: "huge", size: 1000 }]);
    bob.acceptBatch(bob.pendingBatches[0]!.id);
    await waitFor(() => net.get("alice").record(records[0]!.id)?.state === "complete");
    expect(net.get("alice").record(records[1]!.id)).toMatchObject({ state: "declined" });
    expect(net.get("alice").record(records[1]!.id)?.error).toContain("too large");
  });

  it("still asks about a file that was not in the batch", async () => {
    const net = network(["alice", "bob"]);
    const bob = net.get("bob");
    const records = await send(net, [["a", 10], ["b", 10]]);
    await waitFor(() => bob.pendingBatches.length === 1);
    const extra = await net.get("alice").sendFile(toBob, "bob", source("surprise", 10));
    await waitFor(() => net.asked.includes("surprise"));
    expect(bob.record(extra.id)?.state).toBe("waiting");
    // The batch waits for the turn that question holds.
    bob.acceptBatch(bob.pendingBatches[0]!.id);
    await bob.accept(extra.id);
    await waitFor(() => records.every((r) => bob.record(r.id)?.state === "complete"));
    expect(net.asked).toEqual(["surprise"]);
  });

  it("asks again when an offer does not match what was agreed", async () => {
    const net = network(["alice", "bob"]);
    const bob = net.get("bob");
    const base = { v: 1, room: "ABC234", sender: "alice", ts: 1, conversationId: toBob };
    bob.receive("alice", JSON.stringify({
      ...base, kind: "file-batch", id: "batch-1",
      files: [{ id: "f1", name: "a", size: 10, fileType: "text/plain" }],
    }));
    await waitFor(() => bob.pendingBatches.length === 1);
    bob.acceptBatch("batch-1");
    bob.receive("alice", JSON.stringify({
      ...base, kind: "file-offer", id: "f1", name: "a", size: 20, fileType: "text/plain",
      chunkSize: 16384, totalChunks: 1,
    }));
    await waitFor(() => net.asked.length === 1);
    expect(bob.record("f1")?.state).toBe("waiting");
  });

  it("drops a cancelled file from the question", async () => {
    const net = network(["alice", "bob"]);
    const bob = net.get("bob");
    const records = await send(net, [["a", 10], ["b", 10]]);
    await waitFor(() => bob.pendingBatches.length === 1);
    await net.get("alice").cancel(records[0]!.id);
    expect(bob.pendingBatches[0]!.files.map((f) => f.name)).toEqual(["b"]);
    await net.get("alice").cancel(records[1]!.id);
    expect(bob.pendingBatches).toEqual([]);
  });

  it("clears the question and marks the files when the connection drops", async () => {
    const net = network(["alice", "bob"]);
    const bob = net.get("bob");
    const records = await send(net, [["a", 10], ["b", 10]]);
    await waitFor(() => bob.pendingBatches.length === 1);
    bob.handlePeerClose("alice");
    net.get("alice").handlePeerClose("bob");
    expect(bob.pendingBatches).toEqual([]);
    await waitFor(() => records.every((r) => net.get("alice").record(r.id)?.state === "interrupted"));
  });

  it("serves two people at the same time", async () => {
    const net = network(["alice", "bob", "carol"]);
    const forBob = await send(net, [["a", 40_000], ["b", 10]], "bob");
    const forCarol = await send(net, [["a", 40_000], ["b", 10]], "carol");
    for (const name of ["bob", "carol"]) {
      await waitFor(() => net.get(name).pendingBatches.length === 1);
    }
    for (const name of ["bob", "carol"]) net.get(name).acceptBatch(net.get(name).pendingBatches[0]!.id);
    await waitFor(() =>
      [...forBob, ...forCarol].every((r) => net.get("alice").record(r.id)?.state === "complete"),
    );
  });
});
