// Versioned IndexedDB schema (plan §9 2.1 / 3.3).
//
// v1: conversations + messages (Phase 2).
// v2: adds the files store (Phase 3) — an additive, backward-readable
// migration; older builds keep reading their stores, newer builds keep file
// metadata readable if a blob is later removed.
// v3: groups. v4: statuses.
// v5: stickers — the person's custom stickers (0.5 phase 4).
// v6: byExpiry indexes on messages and files for disappearing messages
// (0.5 phase 7). Only records with `expiresAt` are indexed.

// v7 adds encrypted chat content, device keys and contact pins.
// v8 seals files, statuses and stickers too, all with one content key that an app lock can close.
import { prepareVault, type ContentKeyRecord, type DeviceKeyRecord, type FileRow, type MessageRow, type StatusRow, type StickerRow, type Unlock } from "./history-vault.ts";
import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type {
  Conversation,
  GroupRecord,
} from "./storage.ts";

export const DB_NAME = "lanchat";
export const DB_VERSION = 8;

export interface LanChatDB extends DBSchema {
  contacts: { key: string; value: { key: string; verified: boolean } };
  keys: { key: string; value: true | DeviceKeyRecord | ContentKeyRecord };
  conversations: {
    key: string;
    value: Conversation;
    indexes: { byUpdatedAt: number; byPeer: string };
  };
  messages: {
    key: string;
    value: MessageRow;
    indexes: { byConversation: string; byConversationSeq: [string, number]; byExpiry: number };
  };
  files: {
    key: string;
    value: FileRow;
    indexes: { byConversation: string; byExpiry: number };
  };
  groups: {
    key: string;
    value: GroupRecord;
    indexes: { byHost: string };
  };
  statuses: {
    key: string;
    value: StatusRow;
    indexes: { byExpiry: number };
  };
  stickers: {
    key: string;
    value: StickerRow;
  };
}

export interface OpenDbOptions {
  name?: string;
  onBlocked?: (currentVersion: number, blockedVersion: number | null) => void;
  onBlocking?: (currentVersion: number, blockedVersion: number | null) => void;
  onTerminated?: () => void;
  /** Asked when an app lock is on. Without it a locked database refuses to open. */
  unlock?: Unlock;
}

export async function openLanChatDB(options: OpenDbOptions = {}): Promise<IDBPDatabase<LanChatDB>> {
  const connection = await openDB<LanChatDB>(options.name ?? DB_NAME, DB_VERSION, {
    upgrade(db, oldVersion, _newVersion, transaction) {
      if (oldVersion < 7) {
        db.createObjectStore("contacts");
        db.createObjectStore("keys").put(true, "bootstrap");
      }
      if (oldVersion < 8) transaction.objectStore("keys").put(true, "new-content");
      if (oldVersion < 1) {
        const conversations = db.createObjectStore("conversations", { keyPath: "id" });
        conversations.createIndex("byUpdatedAt", "updatedAt");
        conversations.createIndex("byPeer", "peerId");
        const messages = db.createObjectStore("messages", { keyPath: "id" });
        messages.createIndex("byConversation", "conversationId");
        messages.createIndex("byConversationSeq", ["conversationId", "seq"]);
      }
      if (oldVersion < 2) {
        const files = db.createObjectStore("files", { keyPath: "id" });
        files.createIndex("byConversation", "conversationId");
      }
      if (oldVersion < 3) {
        const groups = db.createObjectStore("groups", { keyPath: "id" });
        groups.createIndex("byHost", "hostId");
      }
      if (oldVersion < 4) {
        const statuses = db.createObjectStore("statuses", { keyPath: "authorId" });
        statuses.createIndex("byExpiry", "expiresAt");
      }
      if (oldVersion < 5) {
        db.createObjectStore("stickers", { keyPath: "id" });
      }
      if (oldVersion < 6) {
        for (const name of ["messages", "files"] as const) {
          if (!db.objectStoreNames.contains(name)) continue;
          const store = transaction.objectStore(name);
          if (!store.indexNames.contains("byExpiry")) store.createIndex("byExpiry", "expiresAt");
        }
      }
    },
    blocked(currentVersion, blockedVersion) {
      options.onBlocked?.(currentVersion, blockedVersion);
    },
    blocking(currentVersion, blockedVersion) {
      connection.close();
      options.onBlocking?.(currentVersion, blockedVersion);
    },
    terminated() {
      options.onTerminated?.();
    },
  });
  try {
    await prepareVault(connection, options.unlock);
    return connection;
  } catch (error) {
    connection.close();
    throw error;
  }
}