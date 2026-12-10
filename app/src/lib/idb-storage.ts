// IndexedDB-backed ChatStorage. All writes that must be durable before an
// acknowledgment are transactional across the affected stores.

import type { IDBPDatabase } from "idb";
import type { LanChatDB } from "./db.ts";
import type {
  ExpiryResult,
  HistoryImport,
  ImportResult,
  ChatStorage,
  Conversation,
  CustomSticker,
  ExportData,
  FileMetadata,
  FileRecord,
  GroupRecord,
  MessageRecord,
  StatusRecord,
} from "./storage.ts";

function byRecency(a: Conversation, b: Conversation): number {
  return b.lastMessageAt - a.lastMessageAt || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id);
}

export function byMessageOrder(a: MessageRecord, b: MessageRecord): number {
  return a.ts - b.ts || a.seq - b.seq || a.id.localeCompare(b.id);
}

/** File states that are still moving; such a file is not deleted mid-transfer. */
export const ACTIVE_FILE_STATES = new Set<FileRecord["state"]>(["offering", "waiting", "sending", "receiving"]);
/** How long an expiry sweep waits before checking an active file again. */
export const EXPIRY_RECHECK_MS = 60_000;

/** What is left of a message after it disappears. */
export function tombstone(message: MessageRecord): MessageRecord {
  return {
    id: message.id,
    conversationId: message.conversationId,
    direction: message.direction,
    senderId: message.senderId,
    seq: message.seq,
    ts: message.ts,
    text: "",
    state: message.state,
    ...(message.ackedAt !== undefined ? { ackedAt: message.ackedAt } : {}),
    expired: true,
  };
}

/** Disappearing messages, their tombstones and disappearing files are never exported. */
export function exportableMessage(message: MessageRecord): boolean {
  return !message.expired && message.ttl === undefined;
}

export function exportableFile(file: FileRecord): boolean {
  return file.ttl === undefined;
}

export function fileMetadata(file: FileRecord): FileMetadata {
  const { blob, ...rest } = file;
  return { ...rest, stored: blob !== undefined || rest.onDisk === true };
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

  async saveGroupMessage(message: MessageRecord, group: GroupRecord): Promise<void> {
    const tx = this.db.transaction(["messages", "groups"], "readwrite");
    await tx.objectStore("messages").put(message);
    await tx.objectStore("groups").put(group);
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

  async deleteMessage(id: string): Promise<void> {
    await this.db.delete("messages", id);
  }

  async listStickers(): Promise<CustomSticker[]> {
    const all = await this.db.getAll("stickers");
    return all.sort((a, b) => a.createdAt - b.createdAt);
  }

  async putSticker(sticker: CustomSticker): Promise<void> {
    await this.db.put("stickers", sticker);
  }

  async deleteSticker(id: string): Promise<void> {
    await this.db.delete("stickers", id);
  }

  async putFile(file: FileRecord): Promise<void> {
    await this.db.put("files", file);
  }

  async getFile(id: string): Promise<FileRecord | undefined> {
    return this.db.get("files", id);
  }

  async listAllFiles(): Promise<FileRecord[]> {
    return this.db.getAll("files");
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
    const tx = this.db.transaction(["messages", "conversations", "files", "groups"], "readwrite");
    for (const storeName of ["messages", "files"] as const) {
      const index = tx.objectStore(storeName).index("byConversation");
      let cursor = await index.openCursor(IDBKeyRange.only(id));
      while (cursor) {
        await cursor.delete();
        cursor = await cursor.continue();
      }
    }
    await tx.objectStore("conversations").delete(id);
    await tx.objectStore("groups").delete(id);
    await tx.done;
  }

  async getGroup(id: string): Promise<GroupRecord | undefined> {
    return this.db.get("groups", id);
  }

  async listGroups(): Promise<GroupRecord[]> {
    const all = await this.db.getAll("groups");
    return all.sort((a, b) => b.lastMessageAt - a.lastMessageAt || b.createdAt - a.createdAt);
  }

  async putGroup(group: GroupRecord): Promise<void> {
    await this.db.put("groups", group);
  }

  async patchGroup(id: string, patch: Partial<GroupRecord>): Promise<void> {
    const tx = this.db.transaction("groups", "readwrite");
    const current = await tx.store.get(id);
    if (current) await tx.store.put({ ...current, ...patch, id });
    await tx.done;
  }

  async deleteGroup(id: string): Promise<void> {
    await this.db.delete("groups", id);
  }

  async getStatus(authorId: string): Promise<StatusRecord | undefined> {
    return this.db.get("statuses", authorId);
  }

  async listStatuses(): Promise<StatusRecord[]> {
    return this.db.getAll("statuses");
  }

  async putStatus(status: StatusRecord): Promise<void> {
    await this.db.put("statuses", status);
  }

  async deleteStatus(authorId: string): Promise<void> {
    await this.db.delete("statuses", authorId);
  }

  async clearAll(): Promise<void> {
    const tx = this.db.transaction(["messages", "conversations", "files", "groups"], "readwrite");
    await tx.objectStore("messages").clear();
    await tx.objectStore("conversations").clear();
    await tx.objectStore("files").clear();
    await tx.objectStore("groups").clear();
    await tx.done;
  }

  async exportData(
    scope: { type: "all" } | { type: "chat"; conversationId: string } = { type: "all" },
  ): Promise<ExportData> {
    const tx = this.db.transaction(["messages", "conversations", "files", "groups"], "readonly");
    let conversations: Conversation[];
    let groups: GroupRecord[];
    let messages: MessageRecord[];
    let files: FileRecord[];
    if (scope.type === "chat") {
      const conversation = await tx.objectStore("conversations").get(scope.conversationId);
      conversations = conversation ? [conversation] : [];
      const group = await tx.objectStore("groups").get(scope.conversationId);
      groups = group ? [group] : [];
      messages = await tx.objectStore("messages").index("byConversation").getAll(scope.conversationId);
      files = await tx.objectStore("files").index("byConversation").getAll(scope.conversationId);
    } else {
      conversations = await tx.objectStore("conversations").getAll();
      groups = await tx.objectStore("groups").getAll();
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
      groups,
      messages: messages.filter(exportableMessage).sort(byMessageOrder),
      files: files.filter(exportableFile).map(fileMetadata),
    };
  }

  async expire(now: number): Promise<ExpiryResult> {
    const tx = this.db.transaction(["messages", "files"], "readwrite");
    const range = IDBKeyRange.upperBound(now);
    const result: ExpiryResult = { messages: [], files: [] };
    const messages = tx.objectStore("messages");
    for (const message of await messages.index("byExpiry").getAll(range)) {
      const gone = tombstone(message);
      await messages.put(gone);
      result.messages.push(gone);
    }
    const files = tx.objectStore("files");
    for (const file of await files.index("byExpiry").getAll(range)) {
      if (ACTIVE_FILE_STATES.has(file.state)) {
        await files.put({ ...file, expiresAt: now + EXPIRY_RECHECK_MS });
      } else {
        await files.delete(file.id);
        result.files.push({ id: file.id, conversationId: file.conversationId });
      }
    }
    await tx.done;
    return result;
  }

  async importHistory(data: HistoryImport, stickerLimit: number): Promise<ImportResult> {
    const tx = this.db.transaction(["conversations", "groups", "messages", "files", "stickers"], "readwrite");
    const result: ImportResult = { conversations: 0, groups: 0, messages: 0, files: 0, stickers: 0, skipped: 0 };
    const merge = async <T extends { id: string }>(
      name: "conversations" | "groups" | "messages" | "files",
      records: T[],
      key: "conversations" | "groups" | "messages" | "files",
    ): Promise<void> => {
      const store = tx.objectStore(name);
      for (const record of records) {
        if ((await store.getKey(record.id)) !== undefined) result.skipped += 1;
        else {
          await store.put(record as never);
          result[key] += 1;
        }
      }
    };
    await merge("conversations", data.conversations, "conversations");
    await merge("groups", data.groups, "groups");
    await merge("messages", data.messages, "messages");
    await merge("files", data.files, "files");
    const stickers = tx.objectStore("stickers");
    let room = stickerLimit - (await stickers.count());
    for (const sticker of data.stickers) {
      if ((await stickers.getKey(sticker.id)) !== undefined) result.skipped += 1;
      else if (room > 0) {
        await stickers.put(sticker);
        result.stickers += 1;
        room -= 1;
      }
    }
    await tx.done;
    return result;
  }

  async nextExpiry(): Promise<number | undefined> {
    const tx = this.db.transaction(["messages", "files"], "readonly");
    const first = await tx.objectStore("messages").index("byExpiry").openKeyCursor();
    const firstFile = await tx.objectStore("files").index("byExpiry").openKeyCursor();
    const times = [first?.key, firstFile?.key].filter((t): t is number => typeof t === "number");
    await tx.done;
    return times.length ? Math.min(...times) : undefined;
  }

  }