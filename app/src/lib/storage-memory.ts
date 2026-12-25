// In-memory ChatStorage for headless tests. Supports one-shot fault
// injection so persistence-failure behavior (no ack, visible failed state)
// is exercised without a browser.

import type {
  ChatStorage,
  ExpiryResult,
  HistoryImport,
  ImportResult,
  Conversation,
  CustomSticker,
  ExportData,
  FileMetadata,
  FileRecord,
  GroupRecord,
  MessageRecord,
  StatusRecord,
} from "./storage.ts";
import {
  ACTIVE_FILE_STATES,
  EXPIRY_RECHECK_MS,
  byMessageOrder,
  exportableFile,
  exportableMessage,
  fileMetadata,
  tombstone,
} from "./idb-storage.ts";

function clone<T>(value: T): T {
  if (value === undefined) return value;
  return structuredClone(value);
}

export class MemoryChatStorage implements ChatStorage {
  conversations = new Map<string, Conversation>();
  messages = new Map<string, MessageRecord>();
  files = new Map<string, FileRecord>();
  groups = new Map<string, GroupRecord>();
  statuses = new Map<string, StatusRecord>();
  private failures = new Set<string>();
  private matchers = new Map<string, (arg: never) => boolean>();

  failNext(operation: keyof ChatStorage): void {
    this.failures.add(operation);
  }

  /** Fail the next call whose argument matches, e.g. only the final putFile. */
  failNextMatching<T>(operation: keyof ChatStorage, predicate: (arg: T) => boolean): void {
    this.matchers.set(operation, predicate as (arg: never) => boolean);
  }

  private guard(operation: keyof ChatStorage, arg?: unknown): void {
    if (this.failures.delete(operation)) {
      throw new DOMException("injected storage failure", "QuotaExceededError");
    }
    const matcher = this.matchers.get(operation);
    if (matcher && matcher(arg as never)) {
      this.matchers.delete(operation);
      throw new DOMException("injected storage failure", "QuotaExceededError");
    }
  }

  async getConversation(id: string): Promise<Conversation | undefined> {
    this.guard("getConversation");
    return clone(this.conversations.get(id));
  }

  async listConversations(): Promise<Conversation[]> {
    this.guard("listConversations");
    return [...this.conversations.values()]
      .map(clone)
      .sort((a, b) => b.lastMessageAt - a.lastMessageAt || b.updatedAt - a.updatedAt);
  }

  async putConversation(conversation: Conversation): Promise<void> {
    this.guard("putConversation");
    this.conversations.set(conversation.id, clone(conversation));
  }

  async patchConversation(id: string, patch: Partial<Conversation>): Promise<void> {
    this.guard("patchConversation");
    const current = this.conversations.get(id);
    if (current) this.conversations.set(id, { ...clone(current), ...clone(patch), id });
  }

  async saveOutgoing(message: MessageRecord, conversation: Conversation): Promise<void> {
    this.guard("saveOutgoing", { message, conversation });
    this.messages.set(message.id, clone(message));
    this.conversations.set(conversation.id, clone(conversation));
  }

  async saveIncoming(message: MessageRecord, conversation: Conversation): Promise<void> {
    this.guard("saveIncoming", { message, conversation });
    this.messages.set(message.id, clone(message));
    this.conversations.set(conversation.id, clone(conversation));
  }

  async saveGroupMessage(message: MessageRecord, group: GroupRecord): Promise<void> {
    this.guard("saveGroupMessage");
    this.messages.set(message.id, clone(message));
    this.groups.set(group.id, clone(group));
  }

  async getMessage(id: string): Promise<MessageRecord | undefined> {
    this.guard("getMessage");
    return clone(this.messages.get(id));
  }

  async listMessages(conversationId: string): Promise<MessageRecord[]> {
    this.guard("listMessages");
    return [...this.messages.values()]
      .filter((m) => m.conversationId === conversationId)
      .map(clone)
      .sort(byMessageOrder);
  }

  async patchMessage(id: string, patch: Partial<MessageRecord>): Promise<void> {
    this.guard("patchMessage");
    const current = this.messages.get(id);
    if (current) this.messages.set(id, { ...clone(current), ...clone(patch), id });
  }

  async deleteMessage(id: string): Promise<void> {
    this.guard("deleteMessage");
    this.messages.delete(id);
  }

  readonly stickers = new Map<string, CustomSticker>();

  async listStickers(): Promise<CustomSticker[]> {
    this.guard("listStickers");
    return [...this.stickers.values()].map(clone).sort((a, b) => a.createdAt - b.createdAt);
  }

  async putSticker(sticker: CustomSticker): Promise<void> {
    this.guard("putSticker", sticker);
    this.stickers.set(sticker.id, clone(sticker));
  }

  async deleteSticker(id: string): Promise<void> {
    this.guard("deleteSticker");
    this.stickers.delete(id);
  }

  async putFile(file: FileRecord): Promise<void> {
    this.guard("putFile", file);
    this.files.set(file.id, clone(file));
  }

  async getFile(id: string): Promise<FileRecord | undefined> {
    this.guard("getFile");
    return clone(this.files.get(id));
  }

  async fileBlob(id: string): Promise<Blob | undefined> {
    this.guard("fileBlob");
    return this.files.get(id)?.blob;
  }

  async listAllFiles(): Promise<FileRecord[]> {
    this.guard("listFiles");
    return [...this.files.values()].map(clone);
  }

  async listFiles(conversationId: string): Promise<FileRecord[]> {
    this.guard("listFiles");
    return [...this.files.values()].filter((f) => f.conversationId === conversationId).map(clone);
  }

  async patchFile(id: string, patch: Partial<FileRecord>): Promise<void> {
    this.guard("patchFile");
    const current = this.files.get(id);
    if (current) {
      const next = { ...clone(current), ...clone(patch), id };
      if ("blob" in patch && patch.blob === undefined) delete next.blob;
      this.files.set(id, next);
    }
  }

  async deleteFile(id: string): Promise<void> {
    this.guard("deleteFile");
    this.files.delete(id);
  }

  async getGroup(id: string): Promise<GroupRecord | undefined> {
    this.guard("getGroup");
    return clone(this.groups.get(id));
  }

  async listGroups(): Promise<GroupRecord[]> {
    this.guard("listGroups");
    return [...this.groups.values()].map(clone).sort((a, b) => b.lastMessageAt - a.lastMessageAt);
  }

  async putGroup(group: GroupRecord): Promise<void> {
    this.guard("putGroup");
    this.groups.set(group.id, clone(group));
  }

  async patchGroup(id: string, patch: Partial<GroupRecord>): Promise<void> {
    this.guard("patchGroup");
    const current = this.groups.get(id);
    if (current) this.groups.set(id, { ...clone(current), ...clone(patch), id });
  }

  async deleteGroup(id: string): Promise<void> {
    this.guard("deleteGroup");
    this.groups.delete(id);
  }

  async getStatus(authorId: string): Promise<StatusRecord | undefined> {
    this.guard("getStatus");
    return clone(this.statuses.get(authorId));
  }

  async listStatuses(): Promise<StatusRecord[]> {
    this.guard("listStatuses");
    return [...this.statuses.values()].map(clone);
  }

  async putStatus(status: StatusRecord): Promise<void> {
    this.guard("putStatus");
    this.statuses.set(status.authorId, clone(status));
  }

  async deleteStatus(authorId: string): Promise<void> {
    this.guard("deleteStatus");
    this.statuses.delete(authorId);
  }

  async clearConversation(id: string): Promise<void> {
    this.guard("clearConversation");
    this.conversations.delete(id);
    this.groups.delete(id);
    for (const [mid, message] of this.messages) {
      if (message.conversationId === id) this.messages.delete(mid);
    }
    for (const [fid, file] of this.files) {
      if (file.conversationId === id) this.files.delete(fid);
    }
  }

  async clearAll(): Promise<void> {
    this.guard("clearAll");
    this.conversations.clear();
    this.messages.clear();
    this.files.clear();
    this.groups.clear();
  }

  async exportData(
    scope: { type: "all" } | { type: "chat"; conversationId: string } = { type: "all" },
  ): Promise<ExportData> {
    this.guard("exportData");
    const conversations = [...this.conversations.values()].filter(
      (c) => scope.type === "all" || c.id === scope.conversationId,
    );
    const groups = [...this.groups.values()].filter(
      (g) => scope.type === "all" || g.id === scope.conversationId,
    );
    const messages = [...this.messages.values()].filter(
      (m) => (scope.type === "all" || m.conversationId === scope.conversationId) && exportableMessage(m),
    );
    const files: FileMetadata[] = [...this.files.values()]
      .filter((f) => (scope.type === "all" || f.conversationId === scope.conversationId) && exportableFile(f))
      .map(fileMetadata);
    return clone({
      app: "lanchat",
      version: 1,
      exportedAt: Date.now(),
      scope,
      conversations: conversations.sort((a, b) => b.lastMessageAt - a.lastMessageAt),
      groups,
      messages: messages.sort(byMessageOrder),
      files,
    });
  }

  async expire(now: number): Promise<ExpiryResult> {
    this.guard("expire");
    const result: ExpiryResult = { messages: [], files: [] };
    for (const message of [...this.messages.values()]) {
      if (message.expiresAt === undefined || message.expiresAt > now) continue;
      const gone = tombstone(message);
      this.messages.set(gone.id, gone);
      result.messages.push(clone(gone));
    }
    for (const file of [...this.files.values()]) {
      if (file.expiresAt === undefined || file.expiresAt > now) continue;
      if (ACTIVE_FILE_STATES.has(file.state)) {
        this.files.set(file.id, { ...file, expiresAt: now + EXPIRY_RECHECK_MS });
      } else {
        this.files.delete(file.id);
        result.files.push({ id: file.id, conversationId: file.conversationId });
      }
    }
    return result;
  }

  async importHistory(data: HistoryImport, stickerLimit: number): Promise<ImportResult> {
    this.guard("importHistory");
    const result: ImportResult = { conversations: 0, groups: 0, messages: 0, files: 0, stickers: 0, skipped: 0 };
    const merge = <T extends { id: string }>(map: Map<string, T>, records: T[], key: keyof ImportResult): void => {
      for (const record of records) {
        if (map.has(record.id)) result.skipped += 1;
        else {
          map.set(record.id, clone(record));
          result[key] += 1;
        }
      }
    };
    merge(this.conversations, data.conversations, "conversations");
    merge(this.groups, data.groups, "groups");
    merge(this.messages, data.messages, "messages");
    merge(this.files, data.files, "files");
    for (const sticker of data.stickers) {
      if (this.stickers.has(sticker.id)) result.skipped += 1;
      else if (this.stickers.size < stickerLimit) {
        this.stickers.set(sticker.id, clone(sticker));
        result.stickers += 1;
      }
    }
    return result;
  }

  async nextExpiry(): Promise<number | undefined> {
    this.guard("nextExpiry");
    let next: number | undefined;
    for (const record of [...this.messages.values(), ...this.files.values()]) {
      if (record.expiresAt !== undefined && (next === undefined || record.expiresAt < next)) next = record.expiresAt;
    }
    return next;
  }
}
