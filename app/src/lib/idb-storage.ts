// IndexedDB-backed ChatStorage. All writes that must be durable before an
// acknowledgment are transactional across the affected stores.

import type { IDBPDatabase } from "idb";
import type { LanChatDB } from "./db.ts";
import type {
  ChatStorage,
  Conversation,
  ExportData,
  FileMetadata,
  FileRecord,
  MessageRecord,
} from "./storage.ts";

function byRecency(a: Conversation, b: Conversation): number {
  return b.lastMessageAt - a.lastMessageAt || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id);
}

export function byMessageOrder(a: MessageRecord, b: MessageRecord): number {
  return a.ts - b.ts || a.seq - b.seq || a.id.localeCompare(b.id);
}

export function fileMetadata(file: FileRecord): FileMetadata {
  const { blob, ...rest } = file;
  return { ...rest, stored: blob !== undefined };
}

export class IdbChatStorage implements ChatStorage {
  constructor(private readonly db: IDBPDatabase<LanChatDB>) {}

  async getConversation(id: string): Promise<Conversation | undefined> {
    return this.db.get("conversations", id);
  }

  async listConversations(): Promise<Conversation[]> {
    const all = await this.db.getAll("conversations");
    return all.sort(byRecency);
  }

  async putConversation(conversation: Conversation): Promise<void> {
    await this.db.put("conversations", conversation);
  }

  async patchConversation(id: string, patch: Partial<Conversation>): Promise<void> {
    const tx = this.db.transaction("conversations", "readwrite");
    const current = await tx.store.get(id);
    if (current) await tx.store.put({ ...current, ...patch, id });
    await tx.done;
  }

  async saveOutgoing(message: MessageRecord, conversation: Conversation): Promise<void> {
    const tx = this.db.transaction(["messages", "conversations"], "readwrite");
    await tx.objectStore("messages").put(message);
    await tx.objectStore("conversations").put(conversation);
    await tx.done;
  }

  async saveIncoming(message: MessageRecord, conversation: Conversation): Promise<void> {
    const tx = this.db.transaction(["messages", "conversations"], "readwrite");
    await tx.objectStore("messages").put(message);
    await tx.objectStore("conversations").put(conversation);
    await tx.done;
  }

  async getMessage(id: string): Promise<MessageRecord | undefined> {
    return this.db.get("messages", id);
  }

  async listMessages(conversationId: string): Promise<MessageRecord[]> {
    const all = await this.db.getAllFromIndex("messages", "byConversation", conversationId);
    return all.sort(byMessageOrder);
  }

  async patchMessage(id: string, patch: Partial<MessageRecord>): Promise<void> {
    const tx = this.db.transaction("messages", "readwrite");
    const current = await tx.store.get(id);
    // Never recreate a cleared message from a delayed acknowledgment.
    if (current) await tx.store.put({ ...current, ...patch, id });
    await tx.done;
  }

  async putFile(file: FileRecord): Promise<void> {
    await this.db.put("files", file);
  }

  async getFile(id: string): Promise<FileRecord | undefined> {
    return this.db.get("files", id);
  }

  async listFiles(conversationId: string): Promise<FileRecord[]> {
    return this.db.getAllFromIndex("files", "byConversation", conversationId);
  }

  async patchFile(id: string, patch: Partial<FileRecord>): Promise<void> {
    const tx = this.db.transaction("files", "readwrite");
    const current = await tx.store.get(id);
    if (current) {
      const next = { ...current, ...patch, id };
      if ("blob" in patch && patch.blob === undefined) delete next.blob;
      await tx.store.put(next);
    }
    await tx.done;
  }

  async deleteFile(id: string): Promise<void> {
    await this.db.delete("files", id);
  }

  async clearConversation(id: string): Promise<void> {
    const tx = this.db.transaction(["messages", "conversations", "files"], "readwrite");
    for (const storeName of ["messages", "files"] as const) {
      const index = tx.objectStore(storeName).index("byConversation");
      let cursor = await index.openCursor(IDBKeyRange.only(id));
      while (cursor) {
        await cursor.delete();
        cursor = await cursor.continue();
      }
    }
    await tx.objectStore("conversations").delete(id);
    await tx.done;
  }

  async clearAll(): Promise<void> {
    const tx = this.db.transaction(["messages", "conversations", "files"], "readwrite");
    await tx.objectStore("messages").clear();
    await tx.objectStore("conversations").clear();
    await tx.objectStore("files").clear();
    await tx.done;
  }

  async exportData(
    scope: { type: "all" } | { type: "chat"; conversationId: string } = { type: "all" },
  ): Promise<ExportData> {
    const tx = this.db.transaction(["messages", "conversations", "files"], "readonly");
    let conversations: Conversation[];
    let messages: MessageRecord[];
    let files: FileRecord[];
    if (scope.type === "chat") {
      const conversation = await tx.objectStore("conversations").get(scope.conversationId);
      conversations = conversation ? [conversation] : [];
      messages = await tx.objectStore("messages").index("byConversation").getAll(scope.conversationId);
      files = await tx.objectStore("files").index("byConversation").getAll(scope.conversationId);
    } else {
      conversations = await tx.objectStore("conversations").getAll();
      messages = await tx.objectStore("messages").getAll();
      files = await tx.objectStore("files").getAll();
    }
    await tx.done;
    return {
      app: "lanchat",
      version: 1,
      exportedAt: Date.now(),
      scope,
      conversations: conversations.sort(byRecency),
      messages: messages.sort(byMessageOrder),
      files: files.map(fileMetadata),
    };
  }

  }