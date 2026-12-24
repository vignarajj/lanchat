import { describe, expect, it } from "vitest";
import { Messenger, QUEUE_MAX_PER_CHAT } from "./messaging.ts";
import { MemoryChatStorage } from "./storage-memory.ts";
import type { Profile } from "./profile.ts";
import { conversationIdFor, decodeFrame, type MessageFrame } from "./wire.ts";

// Offline delivery (0.5 phase 3): direct messages written while the other
// person is away wait on the sender's device and go out, in order, with their
// original ids, once that person's identity handshake arrives again.

const alice: Profile = { id: "alice", nick: "Alice", avatar: "", createdAt: 0, updatedAt: 0 };
const bob: Profile = { id: "bob", nick: "Bob", avatar: "", createdAt: 0, updatedAt: 0 };
const CONV = conversationIdFor("alice", "bob");

async function waitFor(predicate: () => boolean, timeout = 2_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeout) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

/**
 * Alice and Bob linked by a switchable channel. Each reconnect gets fresh
 * session ids (as after a page reload or a new room), and may happen in a
 * different room.
 */
function network(storageA = new MemoryChatStorage(), storageB = new MemoryChatStorage()) {
  let up = false;
  let session = 0;
  let idA = "pA0";
  let idB = "pB0";
  const toBob: MessageFrame[] = [];
  let a!: Messenger;
  let b!: Messenger;
  const make = (profile: Profile, storage: MemoryChatStorage, self: "a" | "b", room: string) =>
    new Messenger({
      storage,
      profile,
      room,
      ackTimeoutMs: 5_000,
      transport: {
        isOpen: (peerId) => up && peerId === (self === "a" ? idB : idA),
        send: (peerId, data) => {
          if (!up || peerId !== (self === "a" ? idB : idA)) return false;
          if (self === "a") {
            const frame = decodeFrame(data);
            if (frame?.kind === "msg") toBob.push(frame);
            b.receive(idA, data);
          } else {
            a.receive(idB, data);
          }
          return true;
        },
      },
    });
  a = make(alice, storageA, "a", "ROOM11");
  b = make(bob, storageB, "b", "ROOM11");
  return {
    get a() { return a; },
    get b() { return b; },
    storageA,
    storageB,
    toBob,
    connect(room = "ROOM11") {
      session += 1;
      idA = `pA${session}`;
      idB = `pB${session}`;
      a.room = room;
      b.room = room;
      up = true;
      a.announce(idB);
      b.announce(idA);
    },
    disconnect() {
      up = false;
      a.handlePeerClose(idB);
      b.handlePeerClose(idA);
    },
    /** Alice reloads: a fresh messenger over the same storage. */
    async reloadAlice() {
      a.dispose();
      a = make(alice, storageA, "a", a.room);
      await a.init();
    },
  };
}

async function chatting() {
  const net = network();
  net.connect();
  await net.a.openDirect("bob", "Bob");
  await net.b.openDirect("alice", "Alice");
  net.disconnect();
  return net;
}

describe("offline delivery", () => {
  it("queues a message for an offline person instead of refusing it", async () => {
    const net = await chatting();
    const message = await net.a.sendText(CONV, "see you tomorrow");
    expect(message.state).toBe("queued");
    expect((await net.storageA.getMessage(message.id))?.state).toBe("queued");
    expect(net.toBob).toHaveLength(0);
    expect(net.a.getConversation(CONV)?.lastPreview).toBe("see you tomorrow");
  });

  it("delivers the queue in order with the original ids when they are back, in another room", async () => {
    const net = await chatting();
    const sent = [];
    for (const text of ["one", "two", "three"]) sent.push(await net.a.sendText(CONV, text));
    net.connect("ROOM22");
    await waitFor(() => net.a.getMessages(CONV).every((m) => m.state === "delivered"));
    expect(net.toBob.map((f) => f.text)).toEqual(["one", "two", "three"]);
    expect(net.toBob.map((f) => f.id)).toEqual(sent.map((m) => m.id));
    // Re-stamped for the room they meet in, so the receiver accepts them.
    expect(net.toBob.every((f) => f.room === "ROOM22")).toBe(true);
    await waitFor(() => net.b.getMessages(CONV).length === 3);
    expect(net.b.getMessages(CONV).map((m) => m.text)).toEqual(["one", "two", "three"]);
    expect((await net.storageA.getMessage(sent[2]!.id))?.state).toBe("delivered");
  });

  it("keeps the queue across a reload and sends it once the person connects", async () => {
    const net = await chatting();
    const message = await net.a.sendText(CONV, "written before reload");
    await net.reloadAlice();
    expect(net.a.getMessages(CONV)[0]).toMatchObject({ id: message.id, state: "queued" });
    net.connect();
    await waitFor(() => net.a.getMessages(CONV)[0]?.state === "delivered");
    expect(net.b.getMessages(CONV).map((m) => m.text)).toEqual(["written before reload"]);
  });

  it("re-sends a message whose ack was lost, and the receiver keeps one copy", async () => {
    const net = await chatting();
    net.connect();
    const message = await net.a.sendText(CONV, "ack lost");
    await waitFor(() => net.b.getMessages(CONV).length === 1);
    // Drop the link before Alice processes anything else: pretend the ack never came.
    const stored = net.a.getMessages(CONV)[0]!;
    stored.state = "sent";
    net.disconnect();
    expect(net.a.getMessages(CONV)[0]?.state).toBe("queued");
    net.connect();
    await waitFor(() => net.a.getMessages(CONV)[0]?.state === "delivered");
    expect(net.toBob.filter((f) => f.id === message.id)).toHaveLength(2);
    expect(net.b.getMessages(CONV)).toHaveLength(1);
  });

  it("sends new messages after the queue, never ahead of it", async () => {
    const net = await chatting();
    await net.a.sendText(CONV, "queued first");
    net.connect();
    await net.a.sendText(CONV, "live second");
    await waitFor(() => net.toBob.length === 2);
    expect(net.toBob.map((f) => f.text)).toEqual(["queued first", "live second"]);
  });

  it("never sends a queued message before its local write finished", async () => {
    const net = await chatting();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const save = net.storageA.saveOutgoing.bind(net.storageA);
    net.storageA.saveOutgoing = async (message, conversation) => {
      await gate;
      return save(message, conversation);
    };
    const pending = net.a.sendText(CONV, "slow disk");
    net.connect(); // the person comes back mid-write
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(net.toBob).toHaveLength(0);
    release();
    await pending;
    await waitFor(() => net.a.getMessages(CONV)[0]?.state === "delivered");
    expect(net.toBob.map((f) => f.text)).toEqual(["slow disk"]);
  });

  it("lets the sender cancel a waiting message", async () => {
    const net = await chatting();
    const keep = await net.a.sendText(CONV, "keep");
    const drop = await net.a.sendText(CONV, "never mind");
    expect(await net.a.cancelQueued(drop.id)).toBe(true);
    expect(await net.storageA.getMessage(drop.id)).toBeUndefined();
    expect(net.a.getConversation(CONV)?.lastPreview).toBe("keep");
    expect(await net.a.cancelQueued(drop.id)).toBe(false);
    net.connect();
    await waitFor(() => net.a.getMessages(CONV)[0]?.state === "delivered");
    expect(net.toBob.map((f) => f.text)).toEqual(["keep"]);
    expect(await net.a.cancelQueued(keep.id)).toBe(false); // delivered: too late
  });

  it("queues a manual retry while the person is offline", async () => {
    const net = await chatting();
    net.connect();
    const message = await net.a.sendText(CONV, "retry me");
    await waitFor(() => net.a.getMessages(CONV)[0]?.state === "delivered");
    const stored = net.a.getMessages(CONV)[0]!;
    stored.state = "failed"; // e.g. the ack timed out
    net.disconnect();
    await net.a.retry(message.id);
    expect(net.a.getMessages(CONV)[0]?.state).toBe("queued");
  });

  it("limits how many messages wait for one person", async () => {
    const net = await chatting();
    for (let i = 0; i < QUEUE_MAX_PER_CHAT; i++) await net.a.sendText(CONV, `m${i}`);
    await expect(net.a.sendText(CONV, "one too many")).rejects.toThrow("already waiting");
    expect(net.a.queued(CONV)).toHaveLength(QUEUE_MAX_PER_CHAT);
  });

  it("drains ten full offline queues in order across sender reloads without duplicates", async () => {
    const net = await chatting();
    const expected: [string, string][] = [];
    for (let round = 0; round < 10; round++) {
      for (let i = 0; i < 100; i++) {
        const text = `offline-${round}-${i}`;
        const message = await net.a.sendText(CONV, text);
        expected.push([message.id, text]);
      }
      await expect(net.a.sendText(CONV, "overflow")).rejects.toThrow("already waiting");
      await net.reloadAlice();
      expect(net.a.queued(CONV)).toHaveLength(100);
      net.connect();
      await waitFor(() => net.a.getMessages(CONV).every((m) => m.state === "delivered"), 5_000);
      expect(net.b.getMessages(CONV).map((m) => [m.id, m.text])).toEqual(expected);
      expect(net.storageB.messages.size).toBe(expected.length);
      net.disconnect();
    }
  }, 30_000);
});
