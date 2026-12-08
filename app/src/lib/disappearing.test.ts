import { describe, expect, it } from "vitest";
import { Messenger, timerNoticeText } from "./messaging.ts";
import { MemoryChatStorage } from "./storage-memory.ts";
import type { Profile } from "./profile.ts";
import { conversationIdFor, decodeFrame, disappearLabel, encodeFrame, DISAPPEAR_CHOICES } from "./wire.ts";

const alice: Profile = { id: "alice", nick: "Alice", avatar: "", createdAt: 0, updatedAt: 0 };
const bob: Profile = { id: "bob", nick: "Bob", avatar: "", createdAt: 0, updatedAt: 0 };
const conv = conversationIdFor("alice", "bob");
const HOUR = 3_600_000;
const FIVE_MIN = 300_000;

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 1000 && !predicate(); i++) await new Promise((r) => setTimeout(r, 2));
  if (!predicate()) throw new Error("waitFor timed out");
}

function pair(options: { sa?: MemoryChatStorage; sb?: MemoryChatStorage } = {}) {
  const t = { clock: 1_000_000, up: true };
  const sa = options.sa ?? new MemoryChatStorage();
  const sb = options.sb ?? new MemoryChatStorage();
  const fromA: string[] = [];
  let a!: Messenger;
  let b!: Messenger;
  a = new Messenger({
    storage: sa, profile: alice, room: "ABC234", now: () => t.clock,
    transport: {
      isOpen: (p) => t.up && p === "pB",
      send: (p, d) => { if (!t.up || p !== "pB") return false; fromA.push(d); queueMicrotask(() => b.receive("pA", d)); return true; },
    },
  });
  b = new Messenger({
    storage: sb, profile: bob, room: "ABC234", now: () => t.clock,
    transport: {
      isOpen: (p) => t.up && p === "pA",
      send: (p, d) => { if (!t.up || p !== "pA") return false; queueMicrotask(() => a.receive("pB", d)); return true; },
    },
  });
  // Like real channels: each side's hello goes out before anything it flushes.
  const connect = () => { t.up = true; a.announce("pB"); b.announce("pA"); };
  const disconnect = () => { t.up = false; a.handlePeerClose("pB"); b.handlePeerClose("pA"); };
  return { t, a, b, sa, sb, fromA, connect, disconnect };
}

describe("disappearing-message wire format", () => {
  const base = { v: 1, kind: "msg", room: "ABC234", conversationId: conv, sender: "alice", id: "m1", ts: 1, seq: 0 };
  it("labels the timer choices", () => {
    expect(DISAPPEAR_CHOICES.map(disappearLabel)).toEqual(["5 minutes", "1 hour", "24 hours", "7 days"]);
    expect(timerNoticeText(0)).toBe("Disappearing messages off");
    expect(timerNoticeText(HOUR)).toBe("Disappearing messages: 1 hour");
  });

  it("accepts only the listed timers, and notices only without content", () => {
    const decode = (extra: object) => decodeFrame(JSON.stringify({ ...base, text: "hi", ...extra }));
    expect(decode({ ttl: HOUR })).toMatchObject({ ttl: HOUR });
    expect(decode({ ttl: 0 })).toBeNull();
    expect(decode({ ttl: 1234 })).toBeNull();
    expect(decode({ ttl: "3600000" })).toBeNull();
    expect(decode({ timerVersion: 2 })).toBeNull();
    // A notice has empty text and nothing else attached.
    expect(decode({ timer: HOUR, timerVersion: 1 })).toBeNull();
    const notice = (extra: object) => decodeFrame(JSON.stringify({ ...base, text: "", ...extra }));
    expect(notice({ timer: 0, timerVersion: 3 })).toMatchObject({ timer: 0, timerVersion: 3 });
    expect(notice({ timer: FIVE_MIN, timerVersion: 1 })).toMatchObject({ timer: FIVE_MIN });
    expect(notice({ timer: 42, timerVersion: 1 })).toBeNull();
    expect(notice({ timer: HOUR })).toBeNull();
    expect(notice({ timer: HOUR, timerVersion: 0 })).toBeNull();
    expect(notice({ timer: HOUR, timerVersion: 1.5 })).toBeNull();
    expect(notice({ timer: HOUR, timerVersion: 1, ttl: HOUR })).toBeNull();
    expect(notice({ timer: HOUR, timerVersion: 1, sticker: { pack: "faces", id: "smile" } })).toBeNull();
  });

  it("checks ttl on file offers", () => {
    const offer = {
      v: 1, kind: "file-offer", room: "ABC234", conversationId: conv, sender: "alice", id: "f1", ts: 1,
      name: "a.txt", size: 1, fileType: "text/plain", sha256: "0".repeat(64), chunkSize: 1, totalChunks: 1,
    };
    expect(decodeFrame(JSON.stringify({ ...offer, ttl: FIVE_MIN }))).toMatchObject({ ttl: FIVE_MIN });
    expect(decodeFrame(JSON.stringify(offer))).not.toHaveProperty("ttl");
    expect(decodeFrame(JSON.stringify({ ...offer, ttl: 5 }))).toBeNull();
  });
});

describe("disappearing messages", () => {
  it("sets the timer on both sides and counts down from delivery", async () => {
    const { t, a, b, sa, sb, connect } = pair();
    connect();
    await a.openDirect("bob", "Bob");
    await a.sendText(conv, "before the timer");
    await waitFor(() => b.getMessages(conv).length === 1);

    const notice = await a.setTimer(conv, HOUR);
    expect(notice).toMatchObject({ timer: HOUR, timerVersion: 1, text: "" });
    await waitFor(() => b.timerFor(conv) === HOUR);
    expect(a.timerFor(conv)).toBe(HOUR);
    expect(b.getConversation(conv)).toMatchObject({ disappearAfter: HOUR, timerVersion: 1, timerBy: "alice" });
    expect(b.getConversation(conv)?.lastPreview).toBe("Disappearing messages: 1 hour");
    expect(b.getConversation(conv)?.unread).toBe(1); // only the first message counts
    expect(await a.setTimer(conv, HOUR)).toBeUndefined(); // no change, no notice

    t.clock += 10;
    const sent = await a.sendText(conv, "secret");
    await waitFor(() => b.getMessages(conv).length === 3);
    const received = b.getMessages(conv)[2]!;
    expect(received).toMatchObject({ text: "secret", ttl: HOUR, expiresAt: t.clock + HOUR });
    await waitFor(() => a.getMessages(conv).find((m) => m.id === sent.id)?.state === "delivered");
    expect(a.getMessages(conv).find((m) => m.id === sent.id)?.expiresAt).toBe(t.clock + HOUR);
    expect((await sa.getMessage(sent.id))?.expiresAt).toBe(t.clock + HOUR);

    // Not due yet.
    t.clock += HOUR - 1;
    await a.sweep();
    await b.sweep();
    expect(b.getMessages(conv)).toHaveLength(3);
    // Due: gone on both sides, and the chat list preview moves back.
    t.clock += 1;
    await a.sweep();
    await b.sweep();
    expect(a.getMessages(conv).map((m) => m.text)).toEqual(["before the timer", ""]);
    expect(b.getMessages(conv).map((m) => m.timer ?? m.text)).toEqual(["before the timer", HOUR]);
    expect(b.getConversation(conv)?.lastPreview).toBe("Disappearing messages: 1 hour");
    expect(await sb.getMessage(sent.id)).toMatchObject({ expired: true, text: "" });

    // A resend of the same id (a lost ack) is acknowledged, not shown again.
    const frame = decodeFrame(encodeFrame({ v: 1, kind: "msg", room: "ABC234", conversationId: conv, sender: "alice", id: sent.id, ts: 1, seq: sent.seq, text: "secret", ttl: HOUR }));
    b.receive("pA", JSON.stringify(frame));
    await new Promise((r) => setTimeout(r, 10));
    expect(b.getMessages(conv).some((m) => m.id === sent.id)).toBe(false);

    // Turning it off: later messages stay.
    await b.setTimer(conv, 0);
    await waitFor(() => a.timerFor(conv) === 0);
    const kept = await a.sendText(conv, "kept");
    await waitFor(() => b.getMessages(conv).some((m) => m.id === kept.id));
    expect(b.getMessages(conv).find((m) => m.id === kept.id)?.ttl).toBeUndefined();
    t.clock += 30 * 86_400_000;
    await b.sweep();
    expect(b.getMessages(conv).some((m) => m.id === kept.id)).toBe(true);
    a.dispose();
    b.dispose();
  });

  it("starts the countdown only when a queued message is delivered", async () => {
    const { t, a, b, connect, disconnect } = pair();
    connect();
    await a.openDirect("bob", "Bob");
    await a.setTimer(conv, FIVE_MIN);
    await waitFor(() => b.timerFor(conv) === FIVE_MIN);
    disconnect();
    const waiting = await a.sendText(conv, "while you were away");
    expect(waiting).toMatchObject({ state: "queued", ttl: FIVE_MIN });
    expect(waiting.expiresAt).toBeUndefined();
    t.clock += 10 * FIVE_MIN;
    await a.sweep();
    expect(a.getMessages(conv).some((m) => m.id === waiting.id)).toBe(true);
    connect();
    await waitFor(() => b.getMessages(conv).some((m) => m.id === waiting.id));
    await waitFor(() => a.getMessages(conv).find((m) => m.id === waiting.id)?.state === "delivered");
    expect(a.getMessages(conv).find((m) => m.id === waiting.id)?.expiresAt).toBe(t.clock + FIVE_MIN);
    a.dispose();
    b.dispose();
  });

  it("queues a timer change for an offline person and settles a clash the same way on both sides", async () => {
    const { t, a, b, connect, disconnect } = pair();
    connect();
    await a.openDirect("bob", "Bob");
    await b.openDirect("alice", "Alice");
    disconnect();
    // Both change it while apart: same version, so the larger id ("bob") wins.
    expect((await a.setTimer(conv, HOUR))?.state).toBe("queued");
    expect((await b.setTimer(conv, FIVE_MIN))?.state).toBe("queued");
    t.clock += 1_000; // received notices are stamped later, as on real devices
    connect();
    await waitFor(() => a.timerFor(conv) === FIVE_MIN && b.timerFor(conv) === FIVE_MIN);
    await waitFor(() => a.queued(conv).length === 0 && b.queued(conv).length === 0);
    // The last notice on each side matches the setting in force.
    const last = (m: Messenger) => m.getMessages(conv).filter((x) => x.timer !== undefined).at(-1);
    expect(last(a)?.timer).toBe(FIVE_MIN);
    expect(last(b)?.timer).toBe(FIVE_MIN);
    // Bob never shows Alice's losing notice.
    expect(b.getMessages(conv).filter((x) => x.timer !== undefined)).toHaveLength(1);
    // The next change has a higher version and wins wherever it starts.
    await a.setTimer(conv, 0);
    await waitFor(() => b.timerFor(conv) === 0);
    expect(b.getConversation(conv)?.timerVersion).toBe(2);
    a.dispose();
    b.dispose();
  });

  it("keeps the timer after a reload and removes what came due while closed", async () => {
    const sa = new MemoryChatStorage();
    const first = pair({ sa });
    first.connect();
    await first.a.openDirect("bob", "Bob");
    await first.a.setTimer(conv, FIVE_MIN);
    await waitFor(() => first.b.timerFor(conv) === FIVE_MIN);
    const sent = await first.a.sendText(conv, "short-lived");
    await waitFor(() => first.a.getMessages(conv).find((m) => m.id === sent.id)?.state === "delivered");
    first.a.dispose();
    first.b.dispose();

    let clock = first.t.clock + FIVE_MIN;
    const reloaded = new Messenger({
      storage: sa, profile: alice, room: "ABC234", now: () => clock,
      transport: { isOpen: () => false, send: () => false },
    });
    await reloaded.init();
    expect(reloaded.timerFor(conv)).toBe(FIVE_MIN);
    expect(reloaded.getMessages(conv).some((m) => m.id === sent.id)).toBe(false);
    expect(reloaded.getConversation(conv)?.lastPreview).toBe("Disappearing messages: 5 minutes");
    // Nothing disappearing is exported; the notice explains the gap.
    const exported = await sa.exportData();
    expect(exported.messages.map((m) => m.timer)).toEqual([FIVE_MIN]);
    clock += 1;
    reloaded.dispose();
  });

  it("refuses unsupported timers and group chats", async () => {
    const { a } = pair();
    await a.openDirect("bob", "Bob");
    await expect(a.setTimer(conv, 1234)).rejects.toThrow("unsupported timer");
    await expect(a.setTimer("dm:nobody", HOUR)).rejects.toThrow("unknown conversation");
    a.dispose();
  });
});
