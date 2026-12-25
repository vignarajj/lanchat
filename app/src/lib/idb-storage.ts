// IndexedDB-backed ChatStorage. All writes that must be durable before an
// acknowledgment are transactional across the affected stores.

import { vaultFor } from "./history-vault.ts";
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
  delete rest.saved;
  return { ...rest, stored: blob !== undefined || file.saved === true || rest.onDisk === true };
}

export class IdbChatStorage implements ChatStorage {
  private readonly vault;
  // Reserve write order before encryption yields, so a late ciphertext
  // cannot undo a newer draft, cancellation, expiry sweep or history clear.
  private writes: Promise<void> = Promise.resolve();

  private write<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.writes.then(operation);
    this.writes = result.then(() => undefined, () => undefined);
    return result;
  }

  constructor(private readonly db: IDBPDatabase<LanChatDB>) {
    this.vault = vaultFor(db);
  }

  async getConversation(id: string): Promise<Conversation | undefined> {
    const row = await this.db.get("conversations", id);
    return row && this.vault.openSummary("conversations", row);
  }

  async listConversations(): Promise<Conversation[]> {
    const all = await Promise.all((await this.db.getAll("conversations")).map((row) => this.vault.openSummary("conversations", row)));
    return all.sort(byRecency);
  }

  async putConversation(conversation: Conversation): Promise<void> {
    return this.write(async () => {
      await this.db.put("conversations", await this.vault.summary("conversations", conversation.id, conversation));
    });
  }

  async patchConversation(id: string, patch: Partial<Conversation>): Promise<void> {
    return this.write(async () => {
      patch = await this.vault.summary("conversations", id, patch);
      const tx = this.db.transaction("conversations", "readwrite");
      const current = await tx.store.get(id);
      if (current) await tx.store.put({ ...current, ...patch, id });
      await tx.done;
    });
  }

  async saveOutgoing(message: MessageRecord, conversation: Conversation): Promise<void> {
    return this.write(async () => {
      [message, conversation] = await Promise.all([this.vault.message(message), this.vault.summary("conversations", conversation.id, conversation)]);
      const tx = this.db.transaction(["messages", "conversations"], "readwrite");
      await tx.objectStore("messages").put(message);
      await tx.objectStore("conversations").put(conversation);
      await tx.done;
    });
  }

  async saveIncoming(message: MessageRecord, conversation: Conversation): Promise<void> {
    return this.saveOutgoing(message, conversation);
  }

  async saveGroupMessage(message: MessageRecord, group: GroupRecord): Promise<void> {
    return this.write(async () => {
      [message, group] = await Promise.all([this.vault.message(message), this.vault.summary("groups", group.id, group)]);
      const tx = this.db.transaction(["messages", "groups"], "readwrite");
      await tx.objectStore("messages").put(message);
      await tx.objectStore("groups").put(group);
      await tx.done;
    });
  }

  async getMessage(id: string): Promise<MessageRecord | undefined> {
    const row = await this.db.get("messages", id);
    return row && this.vault.openMessage(row);
  }

  async listMessages(conversationId: string): Promise<MessageRecord[]> {
    const all = await this.db.getAllFromIndex("messages", "byConversation", conversationId);
    return (await Promise.all(all.map((row) => this.vault.openMessage(row)))).sort(byMessageOrder);
  }

  async patchMessage(id: string, patch: Partial<MessageRecord>): Promise<void> {
    return this.write(async () => {
      // Only delivery and expiry metadata may change without resealing the content.
      if (Object.keys(patch).some((key) => !["state", "error", "ackedAt", "receipts", "expiresAt", "ts"].includes(key)))
        throw new Error("Cannot patch authenticated message fields");
      const tx = this.db.transaction("messages", "readwrite");
      const current = await tx.store.get(id);
      // Never recreate a cleared message from a delayed acknowledgment.
      if (current) await tx.store.put({ ...current, ...patch, id });
      await tx.done;
    });
  }

  async deleteMessage(id: string): Promise<void> {
    return this.write(async () => {
      await this.db.delete("messages", id);
    });
  }

  async listStickers(): Promise<CustomSticker[]> {
    const all = await Promise.all((await this.db.getAll("stickers")).map((row) => this.vault.openSticker(row)));
    return all.sort((a, b) => a.createdAt - b.createdAt);
  }

  async putSticker(sticker: CustomSticker): Promise<void> {
    await this.db.put("stickers", await this.vault.sticker(sticker));
  }

  async deleteSticker(id: string): Promise<void> {
    await this.db.delete("stickers", id);
  }

  async putFile(file: FileRecord): Promise<void> {
    return this.write(async () => {
      await this.db.put("files", await this.vault.file(file));
    });
  }

  async getFile(id: string): Promise<FileRecord | undefined> {
    const row = await this.db.get("files", id);
    return row && this.vault.openFile(row);
  }

  async fileBlob(id: string): Promise<Blob | undefined> {
    const row = await this.db.get("files", id);
    return row && this.vault.fileBlob(row);
  }

  async listAllFiles(): Promise<FileRecord[]> {
    return Promise.all((await this.db.getAll("files")).map((row) => this.vault.openFile(row)));
  }

  async listFiles(conversationId: string): Promise<FileRecord[]> {
    const rows = await this.db.getAllFromIndex("files", "byConversation", conversationId);
    return Promise.all(rows.map((row) => this.vault.openFile(row)));
  }

  async patchFile(id: string, patch: Partial<FileRecord>): Promise<void> {
    return this.write(async () => {
      // Only progress and state may change here; the name and bytes are sealed by putFile.
      if ("name" in patch || "blob" in patch) throw new Error("Cannot patch sealed file fields");
      const tx = this.db.transaction("files", "readwrite");
      const current = await tx.store.get(id);
      if (current) await tx.store.put({ ...current, ...patch, id });
      await tx.done;
    });
  }

  async deleteFile(id: string): Promise<void> {
    return this.write(async () => {
      await this.db.delete("files", id);
    });
  }

  async clearConversation(id: string): Promise<void> {
    return this.write(async () => {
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
    });
  }

  async getGroup(id: string): Promise<GroupRecord | undefined> {
    const row = await this.db.get("groups", id);
    return row && this.vault.openSummary("groups", row);
  }

  async listGroups(): Promise<GroupRecord[]> {
    const all = await Promise.all((await this.db.getAll("groups")).map((row) => this.vault.openSummary("groups", row)));
    return all.sort((a, b) => b.lastMessageAt - a.lastMessageAt || b.createdAt - a.createdAt);
  }

  async putGroup(group: GroupRecord): Promise<void> {
    return this.write(async () => {
      await this.db.put("groups", await this.vault.summary("groups", group.id, group));
    });
  }

  async patchGroup(id: string, patch: Partial<GroupRecord>): Promise<void> {
    return this.write(async () => {
      patch = await this.vault.summary("groups", id, patch);
      const tx = this.db.transaction("groups", "readwrite");
      const current = await tx.store.get(id);
      if (current) await tx.store.put({ ...current, ...patch, id });
      await tx.done;
    });
  }

  async deleteGroup(id: string): Promise<void> {
    return this.write(async () => {
      await this.db.delete("groups", id);
    });
  }

  async getStatus(authorId: string): Promise<StatusRecord | undefined> {
    const row = await this.db.get("statuses", authorId);
    return row && this.vault.openStatus(row);
  }

  async listStatuses(): Promise<StatusRecord[]> {
    return Promise.all((await this.db.getAll("statuses")).map((row) => this.vault.openStatus(row)));
  }

  async putStatus(status: StatusRecord): Promise<void> {
    await this.db.put("statuses", await this.vault.status(status));
  }

  async deleteStatus(authorId: string): Promise<void> {
    await this.db.delete("statuses", authorId);
  }

  async clearAll(): Promise<void> {
    return this.write(async () => {
      const tx = this.db.transaction(["messages", "conversations", "files", "groups"], "readwrite");
      await tx.objectStore("messages").clear();
      await tx.objectStore("conversations").clear();
      await tx.objectStore("files").clear();
      await tx.objectStore("groups").clear();
      await tx.done;
    });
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
    conversations = await Promise.all(conversations.map((row) => this.vault.openSummary("conversations", row)));
    groups = await Promise.all(groups.map((row) => this.vault.openSummary("groups", row)));
    messages = await Promise.all(messages.map((row) => this.vault.openMessage(row)));
    files = await Promise.all(files.map((row) => this.vault.openFile(row)));
    return {
      app: "lanchat",
      version: 1,
      exportedAt: Date.now(),
      scope,
      conversations: conversations.sort(byRecency),
      groups,
      messages: messages.filter(exportableMessage).sort(byMessageOrder).map(({ proof: _proof, ...message }) => message),
      files: files.filter(exportableFile).map(fileMetadata),
    };
  }

  async expire(now: number): Promise<ExpiryResult> {
    return this.write(async () => {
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
    });
  }

  async importHistory(data: HistoryImport, stickerLimit: number): Promise<ImportResult> {
    return this.write(async () => {
      const conversations = await Promise.all(data.conversations.map((conversation) => this.vault.summary("conversations", conversation.id, conversation)));
      const groups = await Promise.all(data.groups.map((group) => this.vault.summary("groups", group.id, group)));
      const messages = await Promise.all(data.messages.map((message) => this.vault.message(message)));
      const files = await Promise.all(data.files.map((file) => this.vault.file(file)));
      const sealedStickers = await Promise.all(data.stickers.map((sticker) => this.vault.sticker(sticker)));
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
      await merge("conversations", conversations, "conversations");
      await merge("groups", groups, "groups");
      await merge("messages", messages, "messages");
      await merge("files", files, "files");
      const stickers = tx.objectStore("stickers");
      let room = stickerLimit - (await stickers.count());
      for (const sticker of sealedStickers) {
        if ((await stickers.getKey(sticker.id)) !== undefined) result.skipped += 1;
        else if (room > 0) {
          await stickers.put(sticker);
          result.stickers += 1;
          room -= 1;
        }
      }
      await tx.done;
      return result;
    });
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