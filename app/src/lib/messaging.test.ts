import { describe, expect, it } from "vitest";
import { Messenger } from "./messaging.ts";
import { MemoryChatStorage } from "./storage-memory.ts";
import type { Profile } from "./profile.ts";
import { conversationIdFor, decodeFrame, encodeFrame, type MessageFrame } from "./wire.ts";

const alice: Profile = { id: "alice", nick: "Alice", avatar: "", createdAt: 0, updatedAt: 0 };
const bob: Profile = { id: "bob", nick: "Bob", avatar: "🦊", createdAt: 0, updatedAt: 0 };

async function waitFor(predicate: () => boolean, timeout = 2_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeout) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

interface Harness {
  a: Messenger;
  b: Messenger;
  sa: MemoryChatStorage;
  sb: MemoryChatStorage;
  convA: string;
  convB: string;
  sentByA: string[];
  sentByB: string[];
  setDropAcks(value: boolean): void;
  droppedAcks: string[];
}

async function harness(options: { ackTimeoutMs?: number; typingTtlMs?: number } = {}): Promise<Harness> {
  const sa = new MemoryChatStorage();
  const sb = new MemoryChatStorage();
  const sentByA: string[] = [];
  const sentByB: string[] = [];
  const droppedAcks: string[] = [];
  let dropAcks = false;
  let a!: Messenger;
  let b!: Messenger;

  a = new Messenger({
    storage: sa,
    profile: alice,
    room: "ABC234",
    ackTimeoutMs: options.ackTimeoutMs ?? 60,
    typingTtlMs: options.typingTtlMs ?? 60,
    transport: {
      isOpen: (peerId) => peerId === "pB",
      send: (peerId, data) => {
        if (peerId !== "pB") return false;
        sentByA.push(data);
        const frame = decodeFrame(data);
        if (frame?.kind === "ack" && dropAcks) {
          droppedAcks.push(data);
          return true;
        }
        b.receive("pA", data);
        return true;
      },
    },
  });
  b = new Messenger({
    storage: sb,
    profile: bob,
    room: "ABC234",
    ackTimeoutMs: options.ackTimeoutMs ?? 60,
    typingTtlMs: options.typingTtlMs ?? 60,
    transport: {
      isOpen: (peerId) => peerId === "pA",
      send: (peerId, data) => {
        if (peerId !== "pA") return false;
        sentByB.push(data);
        const frame = decodeFrame(data);
        if (frame?.kind === "ack" && dropAcks) {
          droppedAcks.push(data);
          return true;
        }
        a.receive("pB", data);
        return true;
      },
    },
  });

  a.announce("pB");
  b.announce("pA");
  const convA = conversationIdFor(alice.id, bob.id);
  const convB = conversationIdFor(bob.id, alice.id);
  await a.openDirect(bob.id, bob.nick, bob.avatar);
  await b.openDirect(alice.id, alice.nick, alice.avatar);
  return {
    a,
    b,
    sa,
    sb,
    convA,
    convB,
    sentByA,
    sentByB,
    setDropAcks: (value) => { dropAcks = value; },
    droppedAcks,
  };
}

describe("Messenger", () => {
  it("binds persistent identity from the hello handshake", async () => {
    const h = await harness();
    expect(h.a.getPeer("pB")).toMatchObject({ profileId: "bob", nick: "Bob", avatar: "🦊" });
    expect(h.b.getPeer("pA")).toMatchObject({ profileId: "alice", nick: "Alice" });
    expect(h.a.isPeerOnline(h.convA)).toBe(true);
  });

  it("drops spoofed senders, wrong-room frames and malformed payloads", async () => {
    const h = await harness();
    const spoof: MessageFrame = {
      v: 1,
      kind: "msg",
      room: "ABC234",
      conversationId: h.convA,
      sender: "mallory",
      id: "x1",
      ts: 1,
      seq: 0,
      text: "spoof",
    };
    h.a.receive("pB", encodeFrame(spoof));
    h.a.receive("pB", JSON.stringify({ ...spoof, room: "ZZZ999", sender: "bob" }));
    h.a.receive("pB", "{bad json");
    expect(h.a.getMessages(h.convA)).toEqual([]);
  });

  it("ignores file, group and status frames without raising notices", async () => {
    const notices: string[] = [];
    const a = new Messenger({
      storage: new MemoryChatStorage(),
      profile: alice,
      room: "ABC234",
      transport: { isOpen: () => true, send: () => true },
      events: { onNotice: (text) => notices.push(text) },
    });
    const base = { v: 1, room: "ABC234", sender: bob.id, ts: 1 };
    a.receive("pB", JSON.stringify({ ...base, kind: "hello", id: "h1", conversationId: "", nick: "Bob", avatar: "" }));
    // Frames that belong to the status, group and group-file managers.
    a.receive("pB", JSON.stringify({ ...base, kind: "status-request", id: "s1", conversationId: "", via: bob.id }));
    a.receive("pB", JSON.stringify({ ...base, kind: "group-typing", id: "g1", conversationId: "grp:x", via: bob.id, typing: true }));
    expect(notices).toEqual([]);
    // A real anomaly on a direct frame is still reported.
    a.receive("pB", JSON.stringify({
      ...base, kind: "msg", id: "m1", conversationId: "grp:x", seq: 0, text: "hi",
    }));
    expect(notices).toEqual(["dropped frame for another conversation"]);
  });

  it("exchanges 100 messages each way with sender sequence and no duplicates", async () => {
    const h = await harness();
    for (let i = 0; i < 100; i++) {
      await h.a.sendText(h.convA, `a-${i}`);
      await h.b.sendText(h.convB, `b-${i}`);
    }
    await waitFor(() => {
      const aOut = h.a.getMessages(h.convA).filter((m) => m.direction === "out");
      const bOut = h.b.getMessages(h.convB).filter((m) => m.direction === "out");
      return (
        aOut.length === 100 &&
        bOut.length === 100 &&
        aOut.every((m) => m.state === "delivered") &&
        bOut.every((m) => m.state === "delivered")
      );
    });
    const aOut = h.a.getMessages(h.convA).filter((m) => m.direction === "out");
    const bIn = h.b.getMessages(h.convB).filter((m) => m.direction === "in");
    expect(aOut.map((m) => m.seq)).toEqual(Array.from({ length: 100 }, (_, i) => i));
    expect(bIn.map((m) => m.seq)).toEqual(Array.from({ length: 100 }, (_, i) => i));
    expect(new Set(bIn.map((m) => m.id)).size).toBe(100);
    expect(h.b.getMessages(h.convB).filter((m) => m.direction === "in").length).toBe(100);
  });

  it("times out a lost ack, retries the same id, and dedupes the receiver", async () => {
    const h = await harness({ ackTimeoutMs: 40 });
    h.setDropAcks(true);
    const message = await h.a.sendText(h.convA, "once");
    await waitFor(() => h.a.getMessages(h.convA).find((m) => m.id === message.id)?.state === "failed");
    h.setDropAcks(false);
    await h.a.retry(message.id);
    await waitFor(() => h.a.getMessages(h.convA).find((m) => m.id === message.id)?.state === "delivered");
    const received = h.b.getMessages(h.convB).filter((m) => m.direction === "in");
    expect(received.length).toBe(1);
    expect(received[0]!.id).toBe(message.id);

    // Replay the original frame: idempotent re-ack, still one bubble.
    h.b.receive("pA", h.sentByA.find((frame) => decodeFrame(frame)?.kind === "msg")!);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(h.b.getMessages(h.convB).filter((m) => m.direction === "in").length).toBe(1);
  });

  it("increments unread while closed and resets on open", async () => {
    const h = await harness();
    await h.a.sendText(h.convA, "unread");
    await waitFor(() => h.b.getConversation(h.convB)?.unread === 1);
    await h.b.setActive(h.convB);
    await waitFor(() => h.b.getConversation(h.convB)?.unread === 0);
  });

  it("withholds the ack when the receiver cannot persist", async () => {
    const h = await harness({ ackTimeoutMs: 40 });
    h.sb.failNext("saveIncoming");
    const message = await h.a.sendText(h.convA, "lost");
    await waitFor(() => h.a.getMessages(h.convA).find((m) => m.id === message.id)?.state === "failed");
    expect(h.b.getMessages(h.convB).length).toBe(0);
    expect(h.sb.messages.size).toBe(0);
  });

  it("never sends an outgoing message whose local write failed", async () => {
    const h = await harness();
    h.sa.failNext("saveOutgoing");
    const before = h.sentByA.length;
    const message = await h.a.sendText(h.convA, "doomed");
    expect(message.state).toBe("failed");
    expect(message.error).toBe("storage");
    expect(h.a.getMessages(h.convA)).toHaveLength(0);
    expect(h.a.getConversation(h.convA)?.lastPreview).not.toContain("doomed");
    expect(await h.a.retry(message.id)).toBeUndefined();
    expect(h.sentByA.length).toBe(before);
    expect(h.b.getMessages(h.convB).length).toBe(0);
  });

  it("does not resurrect cleared history from a delayed ack", async () => {
    const h = await harness({ ackTimeoutMs: 40 });
    h.setDropAcks(true);
    await h.a.sendText(h.convA, "clear me");
    await waitFor(() => h.droppedAcks.length === 1);
    await h.a.clearAll();
    expect(h.a.listConversations()).toEqual([]);
    h.a.receive("pB", h.droppedAcks[0]!);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(h.a.listConversations()).toEqual([]);
    expect(await h.sa.listConversations()).toEqual([]);
    expect(await h.sa.listMessages(h.convA)).toEqual([]);
  });

  it("persists drafts and restores them in a fresh messenger", async () => {
    const h = await harness();
    await h.a.setDraft(h.convA, "unfinished thought");
    const restored = new Messenger({
      storage: h.sa,
      profile: alice,
      room: "ABC234",
      transport: { isOpen: () => false, send: () => false },
    });
    await restored.init();
    expect(restored.getConversation(h.convA)?.draft).toBe("unfinished thought");
  });

  it("keeps typing ephemeral and expires it", async () => {
    const h = await harness({ typingTtlMs: 30 });
    h.a.notifyTyping(h.convA);
    await waitFor(() => h.b.isTyping(h.convB));
    await waitFor(() => !h.b.isTyping(h.convB));
    expect(h.sb.messages.size).toBe(0);
  });

  it("queues in-flight messages again when the peer disconnects", async () => {
    const h = await harness({ ackTimeoutMs: 5_000 });
    h.setDropAcks(true);
    const message = await h.a.sendText(h.convA, "in flight");
    h.a.handlePeerClose("pB");
    const stored = h.a.getMessages(h.convA).find((m) => m.id === message.id);
    expect(stored?.state).toBe("queued");
    expect(stored?.error).toBeUndefined();
    await waitFor(() => h.sa.messages.get(message.id)?.state === "queued");
  });

  it("queues unacknowledged outgoing messages again after a reload", async () => {
    const h = await harness({ ackTimeoutMs: 5_000 });
    h.setDropAcks(true);
    const message = await h.a.sendText(h.convA, "in flight at reload");
    await waitFor(() => h.a.getMessages(h.convA).find((m) => m.id === message.id)?.state === "sent");
    const restored = new Messenger({
      storage: h.sa,
      profile: alice,
      room: "ABC234",
      transport: { isOpen: () => false, send: () => false },
    });
    await restored.init();
    const stored = restored.getMessages(h.convA).find((m) => m.id === message.id);
    expect(stored?.state).toBe("queued");
    expect((await h.sa.getMessage(message.id))?.state).toBe("queued");
  });

  it("rejects empty text and text past the quiet cap before creating records", async () => {
    const h = await harness();
    await expect(h.a.sendText(h.convA, "   ")).rejects.toThrow("empty");
    await expect(h.a.sendText(h.convA, "x".repeat(1024 * 1024 + 1))).rejects.toThrow("too big");
    expect(h.a.getMessages(h.convA)).toEqual([]);
  });

  it("sends a very long message in pieces and shows it whole at the other end, once", async () => {
    const h = await harness();
    const long = Array.from({ length: 40_000 }, (_, i) => `line ${i} 😀 é`).join("\n"); // ~900 KB, many pieces
    const sent = await h.a.sendText(h.convA, long);
    await waitFor(() => h.b.getMessages(h.convB).some((m) => m.text.length === long.length));
    await waitFor(() => h.a.getMessages(h.convA).find((m) => m.id === sent.id)?.state === "delivered");
    const received = h.b.getMessages(h.convB).filter((m) => m.id === sent.id);
    expect(received.length).toBe(1);
    expect(received[0]!.text).toBe(long);
  });
});

describe("the hello exchange", () => {
  /** Two messengers whose links can lose the first hello one of them sends. */
  function pair(loseFirstHelloFrom?: "pA" | "pB") {
    const readyA: string[] = [];
    const readyB: string[] = [];
    const sent = { A: [] as string[], B: [] as string[] };
    let lost = false;
    let a!: Messenger;
    let b!: Messenger;
    const wire = (from: "pA" | "pB", log: string[], target: () => Messenger) => ({
      isOpen: () => true,
      send: (_peer: string, data: string): boolean => {
        const kind = decodeFrame(data)?.kind;
        log.push(kind ?? "?");
        if (kind === "hello" && loseFirstHelloFrom === from && !lost) {
          lost = true;
          return true; // sent, and never seen: it reached a channel that was not open yet
        }
        target().receive(from, data);
        return true;
      },
    });
    a = new Messenger({ storage: new MemoryChatStorage(), profile: alice, room: "ABC234", transport: wire("pA", sent.A, () => b), events: { onPeerReady: (p) => readyA.push(p.profileId) } });
    b = new Messenger({ storage: new MemoryChatStorage(), profile: bob, room: "ABC234", transport: wire("pB", sent.B, () => a), events: { onPeerReady: (p) => readyB.push(p.profileId) } });
    return { a, b, readyA, readyB, sent };
  }

  it("makes up for a hello that arrived before the other side's channel was open", () => {
    // Alice's hello is lost. Bob's reaches her, and she answers it.
    const { a, b, readyA, readyB } = pair("pA");
    a.announce("pB");
    expect(b.getPeer("pA")).toBeUndefined();
    b.announce("pA");
    expect(b.getPeer("pA")?.profileId).toBe(alice.id);
    expect(a.getPeer("pB")?.profileId).toBe(bob.id);
    expect(readyA).toEqual([bob.id]);
    expect(readyB).toEqual([alice.id]);
  });

  it("does the same when it is Bob's hello that is lost", () => {
    const { a, b } = pair("pB");
    b.announce("pA");
    a.announce("pB");
    expect(a.getPeer("pB")?.profileId).toBe(bob.id);
    expect(b.getPeer("pA")?.profileId).toBe(alice.id);
  });

  it("settles after a few hellos and tells the app once, when nothing is lost", () => {
    const { a, b, readyA, readyB, sent } = pair();
    a.announce("pB");
    b.announce("pA");
    expect(readyA).toEqual([bob.id]);
    expect(readyB).toEqual([alice.id]);
    expect(sent.A.filter((k) => k === "hello").length).toBeLessThanOrEqual(2);
    expect(sent.B.filter((k) => k === "hello").length).toBeLessThanOrEqual(2);
  });

  it("still passes on a changed name, which is not a repeat", () => {
    const { a, b, readyB } = pair();
    a.announce("pB");
    b.announce("pA");
    a.profile = { ...alice, nick: "Alicia" };
    a.announce("pB");
    expect(b.getPeer("pA")?.nick).toBe("Alicia");
    expect(readyB).toEqual([alice.id, alice.id]);
  });

  it("answers again on a new link to the same person", () => {
    const { a, b, sent } = pair();
    a.announce("pB");
    b.announce("pA");
    const before = sent.A.filter((k) => k === "hello").length;
    a.handlePeerClose("pB");
    b.handlePeerClose("pA");
    b.announce("pA");
    expect(sent.A.filter((k) => k === "hello").length).toBeGreaterThan(before);
  });
});

describe("app messages in a direct chat", () => {
  it("arrive, and a step leaves no preview or unread", async () => {
    const h = await harness();
    await h.a.sendText(h.convA, "Tic-tac-toe move", { app: { t: "game-move", g: "g1", m: [4] } });
    await waitFor(() => h.b.getMessages(h.convB).length === 1);
    expect(h.b.getMessages(h.convB)[0]?.app).toEqual({ t: "game-move", g: "g1", m: [4] });
    const chat = (await h.sb.listConversations()).find((c) => c.id === h.convB);
    expect(chat?.unread).toBe(0);
    expect(chat?.lastPreview).toBe("");
  });

  it("are refused where a disappearing timer is on", async () => {
    const h = await harness();
    await h.a.setTimer(h.convA, 24 * 60 * 60 * 1000);
    await expect(h.a.sendText(h.convA, "Poll", { app: { t: "poll-close", p: "x" } })).rejects.toThrow("disappearing");
  });
});

describe("a pinned chat", () => {
  it("stays pinned after new messages and in storage, until unpinned", async () => {
    const h = await harness();
    await h.b.setPinned(h.convB, 5);
    await h.a.sendText(h.convA, "hi");
    await waitFor(() => h.b.getMessages(h.convB).length === 1);
    const stored = async () => (await h.sb.listConversations()).find((c) => c.id === h.convB);
    expect((await stored())?.pinnedAt).toBe(5);
    await h.b.setPinned(h.convB, undefined);
    expect((await stored())?.pinnedAt).toBeUndefined();
  });
});
