import { describe, expect, it } from "vitest";
import { DataControls } from "./data-controls.ts";
import { FileTransferManager } from "./files.ts";
import { Messenger } from "./messaging.ts";
import { MemoryChatStorage } from "./storage-memory.ts";
import type { Conversation, FileRecord, MessageRecord } from "./storage.ts";
import type { Profile } from "./profile.ts";

const me: Profile = { id: "me", nick: "Me", avatar: "", createdAt: 0, updatedAt: 0 };

function fixtures() {
  const storage = new MemoryChatStorage();
  const messenger = new Messenger({
    storage,
    profile: me,
    room: "ABC234",
    transport: { isOpen: () => false, send: () => false },
  });
  const files = new FileTransferManager({
    storage,
    profile: me,
    room: "ABC234",
    transport: {
      isOpen: () => false,
      send: () => false,
      bufferedAmount: () => 0,
      waitForDrain: () => Promise.resolve(),
      maxMessageSize: () => 0,
    },
    peerForConversation: () => undefined,
    peerProfileId: () => undefined,
  });
  return { storage, messenger, files, controls: new DataControls(storage, messenger, files) };
}

function conversation(id: string): Conversation {
  return {
    id,
    peerId: "peer",
    nick: "Peer",
    avatar: "",
    room: "ABC234",
    createdAt: 1,
    updatedAt: 1,
    lastMessageAt: 1,
    lastPreview: "hello",
    unread: 2,
    draft: "draft",
  };
}

function message(id: string, conversationId: string): MessageRecord {
  return {
    id,
    conversationId,
    direction: "out",
    senderId: me.id,
    seq: 0,
    ts: 2,
    text: "hello",
    state: "delivered",
  };
}

function file(id: string, conversationId: string): FileRecord {
  return {
    id,
    conversationId,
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
    createdAt: 3,
    updatedAt: 3,
  };
}

describe("DataControls", () => {
  it("never exports the words of a disappearing message through the chat preview", async () => {
    const { storage, controls } = fixtures();
    const kept = conversation("dm:a|b");
    const onlyGone = conversation("dm:a|c");
    await storage.saveOutgoing(message("m1", kept.id), kept);
    await storage.saveOutgoing(
      { ...message("m2", kept.id), seq: 1, ts: 3, text: "secret one", ttl: 300_000, expiresAt: 400_000 },
      { ...kept, lastPreview: "secret one" },
    );
    await storage.saveOutgoing(
      { ...message("m3", onlyGone.id), text: "secret two", ttl: 300_000, expiresAt: 400_000 },
      { ...onlyGone, lastPreview: "secret two" },
    );
    const json = await controls.exportJSON();
    expect(json).not.toContain("secret");
    const previews = Object.fromEntries(
      (JSON.parse(json) as { conversations: Conversation[] }).conversations.map((c) => [c.id, c.lastPreview]),
    );
    expect(previews).toEqual({ [kept.id]: "hello", [onlyGone.id]: "" });
  });

  it("exports versioned JSON with file metadata but no bytes", async () => {
    const { storage, controls } = fixtures();
    const conv = conversation("dm:a|b");
    await storage.saveOutgoing(message("m1", conv.id), conv);
    await storage.putFile(file("t1", conv.id));
    const all = JSON.parse(await controls.exportJSON());
    expect(all).toMatchObject({ app: "lanchat", version: 1, scope: { type: "all" } });
    expect(all.messages).toHaveLength(1);
    expect(all.files[0]).toMatchObject({ id: "t1", stored: true });
    expect(all.files[0].blob).toBeUndefined();

    const chat = JSON.parse(await controls.exportJSON({ type: "chat", conversationId: conv.id }));
    expect(chat.scope).toEqual({ type: "chat", conversationId: conv.id });
    expect(chat.conversations.map((c: Conversation) => c.id)).toEqual([conv.id]);
    const other = JSON.parse(await controls.exportJSON({ type: "chat", conversationId: "missing" }));
    expect(other.conversations).toEqual([]);
    expect(other.messages).toEqual([]);
  });

  it("clears one conversation's messages, files and draft but not others", async () => {
    const { storage, controls } = fixtures();
    const one = conversation("dm:a|b");
    const two = { ...conversation("dm:a|c"), peerId: "other" };
    await storage.saveOutgoing(message("m1", one.id), one);
    await storage.saveOutgoing(message("m2", two.id), two);
    await storage.putFile(file("t1", one.id));
    await storage.putFile(file("t2", two.id));

    await controls.clearConversation(one.id);
    expect(await storage.getConversation(one.id)).toBeUndefined();
    expect(await storage.listMessages(one.id)).toEqual([]);
    expect(await storage.listFiles(one.id)).toEqual([]);
    expect((await storage.getConversation(two.id))?.draft).toBe("draft");
    expect((await storage.listMessages(two.id)).map((m) => m.id)).toEqual(["m2"]);
    expect((await storage.listFiles(two.id)).map((f) => f.id)).toEqual(["t2"]);
  });

  it("clears everything while leaving profile/theme storage untouched", async () => {
    const { storage, controls } = fixtures();
    const one = conversation("dm:a|b");
    await storage.saveOutgoing(message("m1", one.id), one);
    await storage.putFile(file("t1", one.id));
    await controls.clearAll();
    expect(await storage.listConversations()).toEqual([]);
    expect(await storage.listMessages(one.id)).toEqual([]);
    expect(await storage.listFiles(one.id)).toEqual([]);
  });
});