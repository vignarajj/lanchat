// In-memory ChatStorage for headless tests. Supports one-shot fault
// injection so persistence-failure behavior (no ack, visible failed state)
// is exercised without a browser.

import type {
  ChatStorage,
  Conversation,
  ExportData,
  FileMetadata,
  FileRecord,
  MessageRecord,
} from "./storage.ts";
import { byMessageOrder, fileMetadata } from "./idb-storage.ts";

function clone<T>(value: T): T {
  if (value === undefined) return value;
  return structuredClone(value);
}

export class MemoryChatStorage implements ChatStorage {
  conversations = new Map<string, Conversation>();
  messages = new Map<string, MessageRecord>();
  files = new Map<string, FileRecord>();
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

  async putFile(file: FileRecord): Promise<void> {
    this.guard("putFile", file);
    this.files.set(file.id, clone(file));
  }

  async getFile(id: string): Promise<FileRecord | undefined> {
    this.guard("getFile");
    return clone(this.files.get(id));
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

  async clearConversation(id: string): Promise<void> {
    this.guard("clearConversation");
    this.conversations.delete(id);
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
  }

  async exportData(
    scope: { type: "all" } | { type: "chat"; conversationId: string } = { type: "all" },
  ): Promise<ExportData> {
    this.guard("exportData");
    const conversations = [...this.conversations.values()].filter(
      (c) => scope.type === "all" || c.id === scope.conversationId,
    );
    const messages = [...this.messages.values()].filter(
      (m) => scope.type === "all" || m.conversationId === scope.conversationId,
    );
    const files: FileMetadata[] = [...this.files.values()]
      .filter((f) => scope.type === "all" || f.conversationId === scope.conversationId)
      .map(fileMetadata);
    return clone({
      app: "lanchat",
      version: 1,
      exportedAt: Date.now(),
      scope,
      conversations: conversations.sort((a, b) => b.lastMessageAt - a.lastMessageAt),
      messages: messages.sort(byMessageOrder),
      files,
    });
  }
}