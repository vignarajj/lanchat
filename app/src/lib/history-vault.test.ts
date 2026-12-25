import "fake-indexeddb/auto";
import { openDB } from "idb";
import { afterEach, describe, expect, it } from "vitest";
import { openLanChatDB } from "./db.ts";
import { DeviceIdentity } from "./device-identity.ts";
import { changeLock, hasLock, type Unlock } from "./history-vault.ts";
import { IdbChatStorage } from "./idb-storage.ts";
import type { Conversation, FileRecord, GroupRecord, MessageRecord } from "./storage.ts";

const open: { close(): void }[] = [];
afterEach(() => open.splice(0).forEach((db) => db.close()));
let n = 0;
const name = () => `vault-${++n}`;
async function db(id: string, unlock?: Unlock) {
  const it = await openLanChatDB({ name: id, ...(unlock ? { unlock } : {}) });
  open.push(it);
  return it;
}
const conversation: Conversation = {
  id: "dm:a|b", peerId: "b", nick: "B", avatar: "", room: "ABC234", createdAt: 1, updatedAt: 1,
  lastMessageAt: 1, lastPreview: "secret preview", unread: 0, draft: "secret draft",
};
const message = (id: string): MessageRecord => ({
  id, conversationId: conversation.id, direction: "out", senderId: "a", seq: 0, ts: 1, text: `secret ${id}`, state: "delivered",
});
const file: FileRecord = {
  id: "f", conversationId: conversation.id, direction: "in", name: "secret plan.txt", size: 11, type: "text/plain", sha256: "",
  chunkSize: 1, totalChunks: 1, state: "complete", progress: 11, createdAt: 1, updatedAt: 1, blob: new Blob(["secret file"]),
};
const status = {
  id: "s", authorId: "b", authorNick: "B", authorAvatar: "", room: "ABC234", caption: "secret caption", mime: "image/png" as const,
  width: 1, height: 1, size: 1, sha256: "", blob: new Blob(["secret picture"]), publishedAt: 1, expiresAt: 2, receivedAt: 1,
};
const sticker = { id: "k", data: "data:image/png;base64,secret", createdAt: 1 };

/** Everything stored, with bytes as text, to look for words that must not be there. */
async function dump(id: string): Promise<string> {
  const raw = await openDB(id);
  let out = "";
  const walk = async (value: unknown): Promise<void> => {
    if (typeof value === "string") out += `${value}\n`;
    else if (value instanceof Blob) out += `${await value.text()}\n`;
    else if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) out += `${new TextDecoder().decode(value as ArrayBuffer)}\n`;
    else if (value && typeof value === "object" && !(value instanceof CryptoKey)) for (const inner of Object.values(value)) await walk(inner);
  };
  for (const table of raw.objectStoreNames) for (const row of await raw.getAll(table)) await walk(row);
  raw.close();
  return out;
}

async function fill(id: string) {
  const it = await db(id);
  const storage = new IdbChatStorage(it);
  await storage.saveOutgoing(message("m"), conversation);
  await storage.putFile(file);
  await storage.putStatus(status);
  await storage.putSticker(sticker);
  return { it, storage };
}

async function readsBack(storage: IdbChatStorage) {
  expect((await storage.getMessage("m"))?.text).toBe("secret m");
  expect(await storage.getConversation(conversation.id)).toEqual(conversation);
  expect(await storage.getFile("f")).toMatchObject({ name: file.name, saved: true });
  const blob = await storage.fileBlob("f");
  expect([blob?.type, await blob?.text()]).toEqual(["text/plain", "secret file"]);
  const seen = await storage.getStatus("b");
  expect([seen?.caption, await seen?.blob.text()]).toEqual(["secret caption", "secret picture"]);
  expect(await storage.listStickers()).toEqual([sticker]);
}

describe("sealed storage", () => {
  it("keeps no file name, bytes, status or sticker readable, and reads them back", async () => {
    const id = name();
    const { storage } = await fill(id);
    await readsBack(storage);
    expect(await dump(id)).not.toContain("secret");
  });

  it("upgrades plain v6 data and v7 sealed data, keeps the v7 signing key, and drops the old history key", async () => {
    const id = name();
    const history = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    const sender = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    const seal7 = async (context: unknown[], data: unknown) => {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const enc = new TextEncoder();
      const additionalData = enc.encode(JSON.stringify(["lanchat-history-1", ...context]));
      return { iv, bytes: await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, history, enc.encode(JSON.stringify(data))) };
    };
    const m = message("m");
    const { text, ...meta } = m;
    const rows = {
      messages: { ...meta, text: "", sealed: await seal7(["messages", m.id, m.conversationId, m.direction, m.senderId, null, m.seq], { text }) },
      conversations: {
        ...conversation, draft: "", lastPreview: "",
        draftBox: await seal7(["conversations", conversation.id, "draft"], conversation.draft),
        previewBox: await seal7(["conversations", conversation.id, "preview"], conversation.lastPreview),
      },
    };
    const old = await openDB(id, 7, {
      upgrade(d) {
        d.createObjectStore("contacts");
        d.createObjectStore("keys");
        for (const table of ["conversations", "messages", "files", "groups", "stickers"]) d.createObjectStore(table, { keyPath: "id" });
        d.createObjectStore("statuses", { keyPath: "authorId" });
      },
    });
    await old.put("keys", { history, sender }, "device");
    await old.put("keys", true, "sealed");
    await old.put("messages", rows.messages);
    await old.put("messages", { ...message("gone"), text: "", expired: true });
    await old.put("conversations", rows.conversations);
    await old.put("files", file);
    await old.put("statuses", status);
    await old.put("stickers", sticker);
    old.close();

    const it = await db(id);
    await readsBack(new IdbChatStorage(it));
    expect(await dump(id)).not.toContain("secret");
    expect(await it.get("keys", "device")).not.toHaveProperty("history");
    const key = Buffer.from(await crypto.subtle.exportKey("raw", sender.publicKey)).toString("base64");
    expect((await DeviceIdentity.open(it)).key).toBe(key);
  });

  it("seals a group's description and picture, and forgets the old ones when they are cleared", async () => {
    const id = name();
    const it2 = await db(id);
    const storage = new IdbChatStorage(it2);
    const group: GroupRecord = {
      id: "g:1", room: "ABC234", name: "Hike", hostId: "a", members: [], createdAt: 1, relaySeq: 0, state: "active",
      lastMessageAt: 1, lastPreview: "", unread: 0, draft: "", about: "secret about", photo: "data:image/png;base64,secret",
    };
    await storage.putGroup(group);
    expect(await storage.getGroup("g:1")).toEqual(group);
    expect(await dump(id)).not.toContain("secret");
    await storage.patchGroup("g:1", { about: "secret two" });
    expect(await storage.getGroup("g:1")).toMatchObject({ about: "secret two", photo: group.photo });
    await storage.patchGroup("g:1", { about: undefined });
    expect((await storage.getGroup("g:1"))?.about).toBeUndefined();
  });

  it("finishes the upgrade when a file's bytes are lost or a record is damaged", async () => {
    const id = name();
    const history = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    const sender = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    const old = await openDB(id, 7, {
      upgrade(d) {
        d.createObjectStore("contacts");
        d.createObjectStore("keys");
        for (const table of ["conversations", "messages", "files", "groups", "stickers"]) d.createObjectStore(table, { keyPath: "id" });
        d.createObjectStore("statuses", { keyPath: "authorId" });
      },
    });
    const box = { iv: new Uint8Array(12), bytes: new ArrayBuffer(32) };
    await old.put("keys", { history, sender }, "device");
    await old.put("messages", { ...message("damaged"), text: "", sealed: box });
    await old.put("messages", message("m"));
    await old.put("conversations", { ...conversation, draft: "", lastPreview: "", draftBox: box, previewBox: box });
    await old.put("files", { ...file, blob: new Blob(["lost bytes"]) });
    await old.put("files", { ...file, id: "f2" });
    old.close();
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = function () {
      return this.size === 10 ? Promise.reject(new DOMException("gone", "NotReadableError")) : read.call(this);
    };
    let storage: IdbChatStorage;
    try {
      storage = new IdbChatStorage(await db(id));
    } finally {
      Blob.prototype.arrayBuffer = read;
    }
    expect((await storage.getMessage("damaged"))?.text).toBe("This message could not be read.");
    expect((await storage.getMessage("m"))?.text).toBe("secret m");
    expect(await storage.getConversation(conversation.id)).toMatchObject({ nick: "B", draft: "" });
    expect((await storage.getFile("f"))?.name).toBe(file.name);
    expect(await storage.fileBlob("f")).toBeUndefined();
    expect(await (await storage.fileBlob("f2"))?.text()).toBe("secret file");
  });

  it("says so, and loses nothing, when there is no room to upgrade", async () => {
    const id = name();
    const old = await openDB(id, 6, {
      upgrade(d) {
        for (const table of ["conversations", "messages", "files", "groups", "stickers"]) d.createObjectStore(table, { keyPath: "id" });
        d.createObjectStore("statuses", { keyPath: "authorId" });
      },
    });
    await old.put("messages", message("m"));
    old.close();
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
      if (this.name === "messages") throw new DOMException("full", "QuotaExceededError");
      return put.apply(this, args);
    };
    try {
      await expect(openLanChatDB({ name: id })).rejects.toThrow("Your chats are still here");
    } finally {
      IDBObjectStore.prototype.put = put;
    }
    expect((await new IdbChatStorage(await db(id)).getMessage("m"))?.text).toBe("secret m");
  });

  it("refuses to start over when the content key is lost", async () => {
    const id = name();
    const { it } = await fill(id);
    await it.delete("keys", "content");
    it.close();
    await expect(openLanChatDB({ name: id })).rejects.toThrow("missing");
  });
});

describe("app lock", () => {
  const pass = "four plain words here";

  it("opens only with the passphrase, and leaves nothing that opens without it", async () => {
    const id = name();
    const { it } = await fill(id);
    const signing = (await DeviceIdentity.open(it)).key;
    await changeLock(it, null, pass);
    expect(await hasLock(it)).toBe(true);
    const stored = JSON.stringify(await it.getAll("keys"), (_, v) => (v instanceof CryptoKey ? "CRYPTOKEY" : v));
    expect(stored).not.toContain("CRYPTOKEY");
    it.close();

    await expect(openLanChatDB({ name: id })).rejects.toThrow("Locked");
    const tries: boolean[] = [];
    const again = await db(id, async (attempt) => {
      tries.push(await attempt("not the passphrase"), await attempt(pass));
    });
    expect(tries).toEqual([false, true]);
    await readsBack(new IdbChatStorage(again));
    expect((await DeviceIdentity.open(again)).key).toBe(signing);
  });

  it("changes and turns off only with the current passphrase", async () => {
    const id = name();
    const { it } = await fill(id);
    await changeLock(it, null, pass);
    await expect(changeLock(it, null, "something else")).rejects.toThrow("not right");
    await expect(changeLock(it, "wrong", null)).rejects.toThrow("not right");
    await changeLock(it, pass, "another passphrase");
    await expect(changeLock(it, pass, null)).rejects.toThrow("not right");
    await changeLock(it, "another passphrase", null);
    expect(await hasLock(it)).toBe(false);
    it.close();
    await readsBack(new IdbChatStorage(await db(id)));
  });
});
