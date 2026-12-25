import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { openLanChatDB } from "./db.ts";
import { DeviceIdentity } from "./device-identity.ts";
import type { MessageRecord } from "./storage.ts";
import { decodeFrame } from "./wire.ts";

const dbs: { close(): void }[] = [];
const room = "ABC123";
const binding = "test-link-A-B";
async function device(name: string = crypto.randomUUID()) {
  const db = await openLanChatDB({ name });
  dbs.push(db);
  return DeviceIdentity.open(db);
}
afterEach(() => {
  while (dbs.length) dbs.pop()?.close();
});

describe("sender devices", () => {
  it("binds the introduction to the room, direction and connection", async () => {
    const a = await device(), b = await device();
    const hello = await a.introduction(room, "alice", "bob", binding);
    await expect(b.authenticate(hello, "XYZ123", "alice", "bob", binding)).rejects.toThrow();
    await expect(b.authenticate(hello, room, "bob", "alice", binding)).rejects.toThrow();
    await expect(b.authenticate(hello, room, "alice", "bob", "other-link")).rejects.toThrow();
    const current = await b.authenticate(hello, room, "alice", "bob", binding);
    expect(current.verified).toBe(false);
  });

  it("requires manual comparison, keeps verification, and blocks changed keys", async () => {
    const name = crypto.randomUUID();
    const a = await device(), b = await device(name), c = await device();
    const hello = await a.introduction(room, "alice", "bob", binding);
    const mine = await b.authenticate(hello, room, "alice", "bob", binding);
    const theirs = await a.authenticate(await b.introduction(room, "bob", "alice", "reverse"), room, "bob", "alice", "reverse");
    expect(mine.code).toBeTruthy();
    expect(mine.code).toEqual(theirs.code);
    await expect(b.confirm("alice", "wrong")).rejects.toThrow();
    await b.confirm("alice", mine.code);
    const back = await device(name);
    expect((await back.authenticate(hello, room, "alice", "bob", binding)).verified).toBe(true);
    const changed = await c.introduction(room, "alice", "bob", binding);
    await expect(back.authenticate(changed, room, "alice", "bob", binding)).rejects.toThrow();
    const replacement = back.contacts().alice!;
    expect(replacement.verified).toBe(false);
    expect(replacement.code).not.toBe(mine.code);
    await expect(back.confirm("alice", mine.code)).rejects.toThrow();
    await expect(back.confirm("alice", replacement.code)).resolves.toBe(true);
    expect((await back.authenticate(changed, room, "alice", "bob", binding)).verified).toBe(true);
    await back.forget("alice");
    expect((await back.authenticate(changed, room, "alice", "bob", binding)).verified).toBe(false);
    await expect(back.authenticate(hello, room, "alice", "bob", binding)).rejects.toThrow();
  });

  it.each(["msg", "group-msg"] as const)("rejects altered or unsigned %s frames", async kind => {
    const a = await device(), b = await device();
    await b.authenticate(await a.introduction(room, "alice", "bob", binding), room, "alice", "bob", binding);
    const m: MessageRecord = {
      id: "message1", senderId: "alice", conversationId: kind === "msg" ? "dm:alice|bob" : "grp:test",
      text: "original", ts: 123, seq: 1, relaySeq: 7, direction: "out", state: "queued",
    };
    const proof = await a.signMessage(kind, room, m);
    const data = { v: 1, kind, room, id: m.id, sender: m.senderId, conversationId: m.conversationId,
      text: m.text, seq: m.seq, ts: m.ts, proof, ...(kind === "group-msg" ? { via: "carol", relaySeq: 7 } : {}) };
    const wire = (patch: Record<string, unknown>) => JSON.parse(JSON.stringify({ ...data, ...patch }));
    const frame = decodeFrame(JSON.stringify(data));
    if (!frame || (frame.kind !== "msg" && frame.kind !== "group-msg")) throw Error("decode failed");
    expect(await b.accepts(frame)).toBe(true);
    if (kind === "group-msg") expect(await b.accepts(wire({ relaySeq: 8 }))).toBe(false);
    for (const patch of [{ sender: "carol" }, { room: "XYZ123" }, { id: "message2" }, { conversationId: "other" },
      { text: "altered" }, { seq: 9 }, { proof: undefined }, { sticker: { pack: "faces", id: "smile" } }]) {
      expect(await b.accepts(wire(patch))).toBe(false);
    }
  });
});
