import "fake-indexeddb/auto";
import { openDB } from "idb";
import { afterEach, describe, expect, it } from "vitest";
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
    expect([...db.objectStoreNames].sort()).toEqual(["conversations", "files", "groups", "messages", "statuses"]);
    const tx = db.transaction("messages", "readonly");
    expect([...tx.store.indexNames].sort()).toEqual(["byConversation", "byConversationSeq"]);
    await tx.done;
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
    expect([...db.objectStoreNames].sort()).toEqual(["conversations", "files", "groups", "messages", "statuses"]);
    const storage = new IdbChatStorage(db);
    expect((await storage.getConversation("dm:a|b"))?.nick).toBe("Peer");
    expect((await storage.listMessages("dm:a|b")).map((m) => m.id)).toEqual(["m1"]);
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
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(blocked).toBe(true);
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
    expect((await storage.getFile("t1"))?.blob).toBeDefined();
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