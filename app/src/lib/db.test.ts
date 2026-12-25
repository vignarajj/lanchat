import "fake-indexeddb/auto";
import { openDB } from "idb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openLanChatDB, DB_VERSION } from "./db.ts";
import { IdbChatStorage } from "./idb-storage.ts";
import type { Conversation, FileRecord, MessageRecord } from "./storage.ts";

let counter = 0;
const openDbs: { close(): void }[] = [];

function uniqueName(): string {
  counter += 1;
  return `lanchat-test-${Date.now()}-${counter}`;
}

afterEach(() => {
  while (openDbs.length) openDbs.pop()?.close();
});

function conversation(id: string, peerId = "peer"): Conversation {
  return {
    id,
    peerId,
    nick: "Peer",
    avatar: "",
    room: "ABC234",
    createdAt: 1,
    updatedAt: 1,
    lastMessageAt: 1,
    lastPreview: "",
    unread: 0,
    draft: "",
  };
}

function message(id: string, conversationId: string, seq: number): MessageRecord {
  return {
    id,
    conversationId,
    direction: "out",
    senderId: "me",
    seq,
    ts: seq + 1,
    text: `message ${seq}`,
    state: "delivered",
  };
}

describe("IndexedDB schema", () => {
  it("creates the current schema with stores and indexes", async () => {
    const db = await openLanChatDB({ name: uniqueName() });
    openDbs.push(db);
    expect(db.version).toBe(DB_VERSION);
    expect([...db.objectStoreNames].sort()).toEqual(["contacts", "conversations", "files", "groups", "keys", "messages", "statuses", "stickers"]);
    const tx = db.transaction(["messages", "files"], "readonly");
    expect([...tx.objectStore("messages").indexNames].sort()).toEqual(["byConversation", "byConversationSeq", "byExpiry"]);
    expect([...tx.objectStore("files").indexNames].sort()).toEqual(["byConversation", "byExpiry"]);
    await tx.done;
  });

  it("upgrades a v5 database to v6 with expiry indexes and keeps records", async () => {
    const name = uniqueName();
    const old = await openDB(name, 5, {
      upgrade(db) {
        db.createObjectStore("conversations", { keyPath: "id" });
        const messages = db.createObjectStore("messages", { keyPath: "id" });
        messages.createIndex("byConversation", "conversationId");
        db.createObjectStore("files", { keyPath: "id" }).createIndex("byConversation", "conversationId");
        db.createObjectStore("groups", { keyPath: "id" });
        db.createObjectStore("statuses", { keyPath: "authorId" });
        db.createObjectStore("stickers", { keyPath: "id" });
      },
    });
    await old.put("messages", message("m1", "dm:a|b", 0));
    old.close();
    const db = await openLanChatDB({ name });
    openDbs.push(db);
    expect(db.version).toBe(DB_VERSION);
    const storage = new IdbChatStorage(db);
    expect((await storage.getMessage("m1"))?.text).toBe("message 0");
    // Old records have no expiry and are never swept.
    expect(await storage.nextExpiry()).toBeUndefined();
    expect(await storage.expire(Number.MAX_SAFE_INTEGER)).toEqual({ messages: [], files: [] });
  });

  it("sweeps due disappearing messages and files, and never exports them", async () => {
    const db = await openLanChatDB({ name: uniqueName() });
    openDbs.push(db);
    const storage = new IdbChatStorage(db);
    const id = "dm:a|b";
    await storage.putConversation(conversation(id));
    await storage.saveOutgoing(message("keep", id, 0), conversation(id));
    await storage.saveOutgoing(
      { ...message("soon", id, 1), ttl: 300_000, expiresAt: 1_000, sticker: { pack: "faces", id: "smile" } },
      conversation(id),
    );
    await storage.saveOutgoing({ ...message("later", id, 2), ttl: 300_000, expiresAt: 5_000 }, conversation(id));
    await storage.saveOutgoing({ ...message("waiting", id, 3), ttl: 300_000, state: "queued" }, conversation(id));
    const file = (fid: string, state: FileRecord["state"], expiresAt: number): FileRecord => ({
      id: fid,
      conversationId: id,
      direction: "in",
      name: `${fid}.txt`,
      size: 1,
      type: "text/plain",
      sha256: "0".repeat(64),
      chunkSize: 1,
      totalChunks: 1,
      state,
      progress: 1,
      createdAt: 1,
      updatedAt: 1,
      ttl: 300_000,
      expiresAt,
    });
    await storage.putFile(file("done", "complete", 1_500));
    await storage.putFile(file("moving", "receiving", 1_500));
    await storage.putFile({ ...file("plain", "complete", 0), ttl: undefined, expiresAt: undefined });

    expect(await storage.nextExpiry()).toBe(1_000);
    const exported = await storage.exportData();
    expect(exported.messages.map((m) => m.id)).toEqual(["keep"]);
    expect(exported.files.map((f) => f.id)).toEqual(["plain"]);

    const swept = await storage.expire(2_000);
    expect(swept.messages.map((m) => m.id)).toEqual(["soon"]);
    expect(swept.files).toEqual([{ id: "done", conversationId: id }]);
    const gone = await storage.getMessage("soon");
    expect(gone).toMatchObject({ id: "soon", seq: 1, text: "", expired: true });
    expect(gone?.sticker).toBeUndefined();
    expect(gone?.expiresAt).toBeUndefined();
    expect(await storage.getFile("done")).toBeUndefined();
    // A transfer still moving is checked again a minute later, not deleted.
    expect((await storage.getFile("moving"))?.expiresAt).toBe(62_000);
    expect(await storage.nextExpiry()).toBe(5_000);
    expect((await storage.exportData()).messages.map((m) => m.id)).toEqual(["keep"]);
  });

  it("upgrades a v1 database additively and keeps existing records", async () => {
    const name = uniqueName();
    const v1 = await openDB(name, 1, {
      upgrade(db) {
        const conversations = db.createObjectStore("conversations", { keyPath: "id" });
        conversations.createIndex("byUpdatedAt", "updatedAt");
        conversations.createIndex("byPeer", "peerId");
        const messages = db.createObjectStore("messages", { keyPath: "id" });
        messages.createIndex("byConversation", "conversationId");
        messages.createIndex("byConversationSeq", ["conversationId", "seq"]);
      },
    });
    await v1.put("conversations", conversation("dm:a|b"));
    await v1.put("messages", message("m1", "dm:a|b", 0));
    v1.close();

    const db = await openLanChatDB({ name });
    openDbs.push(db);
    expect([...db.objectStoreNames].sort()).toEqual(["contacts", "conversations", "files", "groups", "keys", "messages", "statuses", "stickers"]);
    const storage = new IdbChatStorage(db);
    expect((await storage.getConversation("dm:a|b"))?.nick).toBe("Peer");
    expect((await storage.listMessages("dm:a|b")).map((m) => m.id)).toEqual(["m1"]);
  });

  it("upgrades a v4 database to v5 with a stickers store and keeps statuses", async () => {
    // Build a genuine v4 database, then open it with the current code.
    const fresh = uniqueName();
    const old = await openDB(fresh, 4, {
      upgrade(db) {
        db.createObjectStore("conversations", { keyPath: "id" });
        db.createObjectStore("messages", { keyPath: "id" }).createIndex("byConversation", "conversationId");
        db.createObjectStore("files", { keyPath: "id" });
        db.createObjectStore("groups", { keyPath: "id" });
        db.createObjectStore("statuses", { keyPath: "authorId" });
      },
    });
    await old.put("statuses", { id: "s", authorId: "a", caption: "hi", mime: "image/png", expiresAt: 1, blob: new Blob(["pic"]) });
    old.close();
    const db = await openLanChatDB({ name: fresh });
    openDbs.push(db);
    expect(db.version).toBe(DB_VERSION);
    expect(await db.get("statuses", "a")).toMatchObject({ authorId: "a", caption: "" });
    const storage = new IdbChatStorage(db);
    const status = await storage.getStatus("a");
    expect(status?.caption).toBe("hi");
    expect(await status?.blob.text()).toBe("pic");
    await storage.putSticker({ id: "s2", data: "data:image/png;base64,BB==", createdAt: 2 });
    await storage.putSticker({ id: "s1", data: "data:image/png;base64,AA==", createdAt: 1 });
    expect((await storage.listStickers()).map((s) => s.id)).toEqual(["s1", "s2"]);
    await storage.deleteSticker("s1");
    expect((await storage.listStickers()).map((s) => s.id)).toEqual(["s2"]);
    // Clearing chat history keeps the person's stickers, like the profile.
    await storage.clearAll();
    expect(await storage.listStickers()).toHaveLength(1);
    await storage.saveOutgoing(message("q1", "dm:a|b", 0), conversation("dm:a|b"));
    await storage.deleteMessage("q1");
    expect(await storage.getMessage("q1")).toBeUndefined();
  });

  it("surfaces a blocked upgrade instead of silently resetting", async () => {
    const name = uniqueName();
    const raw = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("conversations", { keyPath: "id" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    let blocked = false;
    const pending = openLanChatDB({ name, onBlocked: () => { blocked = true; } });
    await vi.waitFor(() => expect(blocked).toBe(true));
    raw.close();
    const db = await pending;
    openDbs.push(db);
    expect(db.version).toBe(DB_VERSION);
  });

  it("stores messages/files transactionally and exports metadata only", async () => {
    const db = await openLanChatDB({ name: uniqueName() });
    openDbs.push(db);
    const storage = new IdbChatStorage(db);
    const conv = conversation("dm:a|b");
    const msg = message("m1", conv.id, 0);
    await storage.saveOutgoing(msg, conv);
    await storage.saveIncoming({ ...message("m2", conv.id, 1), direction: "in", senderId: "peer" }, {
      ...conv,
      unread: 1,
      lastPreview: "message 1",
    });
    expect((await storage.getConversation(conv.id))?.unread).toBe(1);
    expect((await storage.listMessages(conv.id)).map((m) => m.id)).toEqual(["m1", "m2"]);

    const file: FileRecord = {
      id: "t1",
      conversationId: conv.id,
      direction: "in",
      name: "a.txt",
      size: 3,
      type: "text/plain",
      sha256: "a".repeat(64),
      chunkSize: 16 * 1024,
      totalChunks: 1,
      state: "complete",
      progress: 3,
      blob: new Blob([new Uint8Array([1, 2, 3])]),
      createdAt: 2,
      updatedAt: 2,
    };
    await storage.putFile(file);
    const exported = await storage.exportData();
    expect(exported.app).toBe("lanchat");
    expect(exported.version).toBe(1);
    expect(exported.files[0]).toMatchObject({ id: "t1", stored: true });
    expect("blob" in exported.files[0]!).toBe(false);

    await storage.clearConversation(conv.id);
    expect(await storage.getConversation(conv.id)).toBeUndefined();
    expect(await storage.listMessages(conv.id)).toEqual([]);
    expect(await storage.listFiles(conv.id)).toEqual([]);

    await storage.saveOutgoing(msg, conv);
    await storage.clearAll();
    expect(await storage.listConversations()).toEqual([]);
    expect(await storage.listMessages(conv.id)).toEqual([]);
  });

  it("stores one status per author and replaces it", async () => {
    const db = await openLanChatDB({ name: uniqueName() });
    openDbs.push(db);
    const storage = new IdbChatStorage(db);
    const status = {
      id: "s1",
      authorId: "peer",
      authorNick: "Peer",
      authorAvatar: "",
      room: "ABC234",
      caption: "one",
      mime: "image/jpeg" as const,
      width: 2,
      height: 2,
      size: 3,
      sha256: "a".repeat(64),
      blob: new Blob([new Uint8Array([1, 2, 3])]),
      publishedAt: 1,
      expiresAt: 2,
      receivedAt: 1,
    };
    await storage.putStatus(status);
    await storage.putStatus({ ...status, id: "s2", caption: "two" });
    const all = await storage.listStatuses();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ id: "s2", caption: "two" });
    await storage.deleteStatus("peer");
    expect(await storage.listStatuses()).toEqual([]);
  });

  it("preserves a stored blob across metadata patches", async () => {
    const db = await openLanChatDB({ name: uniqueName() });
    openDbs.push(db);
    const storage = new IdbChatStorage(db);
    const file: FileRecord = {
      id: "t1",
      conversationId: "dm:a|b",
      direction: "in",
      name: "a.txt",
      size: 3,
      type: "text/plain",
      sha256: "a".repeat(64),
      chunkSize: 16 * 1024,
      totalChunks: 1,
      state: "complete",
      progress: 3,
      blob: new Blob([new Uint8Array([1, 2, 3])]),
      createdAt: 2,
      updatedAt: 2,
    };
    await storage.putFile(file);
    await storage.patchFile("t1", { progress: 3, state: "complete" });
    expect(await storage.getFile("t1")).toMatchObject({ saved: true, name: "a.txt" });
    expect(new Uint8Array(await (await storage.fileBlob("t1"))!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    await expect(storage.patchFile("t1", { name: "b.txt" })).rejects.toThrow();
  });

  it("does not recreate a cleared message from a delayed patch", async () => {
    const db = await openLanChatDB({ name: uniqueName() });
    openDbs.push(db);
    const storage = new IdbChatStorage(db);
    const conv = conversation("dm:a|b");
    await storage.saveOutgoing(message("m1", conv.id, 0), conv);
    await storage.clearConversation(conv.id);
    await storage.patchMessage("m1", { state: "delivered" });
    expect(await storage.getMessage("m1")).toBeUndefined();
  });
});
describe("local history protection", () => {
  it("migrates multiple batches of v6 messages, groups and drafts and resumes safely", async () => {
    const name = uniqueName();
    const old = await openDB(name, 6, {
      upgrade(db) {
        for (const table of ["groups", "conversations", "messages"])
          db.createObjectStore(table, { keyPath: "id" });
      },
    });
    const c = { ...conversation("dm:me|peer"), draft: "old draft", lastPreview: "old preview" };
    await old.put("conversations", c);
    await old.put("groups", { ...c, id: "grp:demo", name: "Team" });
    for (let i = 0; i < 67; i++) await old.put("messages", message(String(i), c.id, i));
    old.close();
    const db = await openLanChatDB({ name });
    openDbs.push(db);
    expect((await db.getAll("messages")).every(row => row.text === "" && row.sealed)).toBe(true);
    expect((await db.get("groups", "grp:demo"))?.lastPreview).toBe("");
    expect((await db.get("conversations", c.id))?.draft).toBe("");
    const original = await db.get("messages", "2");
    await db.delete("keys", "sealed-8");
    db.close();
    const again = await openLanChatDB({ name });
    openDbs.push(again);
    const storage = new IdbChatStorage(again);
    expect((await storage.getMessage("66"))?.text).toBe("message 66");
    expect(await again.get("messages", "2")).toEqual(original);
    expect((await storage.getGroup("grp:demo"))?.lastPreview).toBe(c.lastPreview);
    expect((await storage.getConversation(c.id))?.draft).toBe(c.draft);
  });

  it("seals messages, drafts and previews, then reads them after reopening", async () => {
    const name = uniqueName();
    const db = await openLanChatDB({ name });
    openDbs.push(db);
    const storage = new IdbChatStorage(db);
    const c = { ...conversation("dm:me|peer"), lastPreview: "private preview", draft: "private draft" };
    await storage.saveOutgoing({ ...message("a", c.id, 0), text: "private body" }, c);
    await storage.saveOutgoing({ ...message("b", c.id, 1), text: "private body" }, c);
    await storage.patchConversation(c.id, { draft: "private revision" });
    const [a,b] = await db.getAll("messages");
    expect(JSON.stringify([a,b,await db.get("conversations", c.id)])).not.toContain("private");
    expect(a?.sealed?.iv).toBeDefined();
    expect(a?.sealed?.iv).not.toEqual(b?.sealed?.iv);
    db.close();
    const reopened = await openLanChatDB({ name });
    openDbs.push(reopened);
    const after = new IdbChatStorage(reopened);
    expect((await after.getMessage("a"))?.text).toBe("private body");
    expect(await after.getConversation(c.id)).toMatchObject({ lastPreview: "private preview", draft: "private revision" });
  });

  it("rejects ciphertext swapped between two messages", async () => {
    const db = await openLanChatDB({ name: uniqueName() });
    openDbs.push(db);
    const storage = new IdbChatStorage(db);
    const c = conversation("dm:me|peer");
    await storage.saveOutgoing(message("a", c.id, 0), c);
    await storage.saveOutgoing(message("b", c.id, 1), c);
    const [a,b] = await db.getAll("messages");
    await db.put("messages", { ...a!, sealed: b!.sealed! });
    await expect(storage.getMessage("a")).rejects.toThrow();
    expect((await storage.getMessage("b"))?.text).toBe("message 1");
  });

  it("does not silently replace a lost device key", async () => {
    const name = uniqueName();
    const db = await openLanChatDB({ name });
    openDbs.push(db);
    const c = conversation("dm:me|peer");
    await new IdbChatStorage(db).saveOutgoing(message("a", c.id, 0), c);
    await db.delete("keys", "device");
    db.close();
    await expect(openLanChatDB({ name })).rejects.toThrow();
  });

  it("never restores a message after a concurrent clear", async () => {
    const db = await openLanChatDB({ name: uniqueName() });
    openDbs.push(db);
    const storage = new IdbChatStorage(db);
    const c = conversation("dm:me|peer");
    await storage.putConversation(c);
    await Promise.all([storage.saveOutgoing(message("a", c.id, 0), c), storage.clearConversation(c.id)]);
    expect(await storage.getMessage("a")).toBeUndefined();
  });
});
