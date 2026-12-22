// Data controls (plan §9 2.3): versioned JSON export and clear-history.
// Clearing cancels in-flight transfers first, then removes local records.
// Profile and theme live outside IndexedDB and are deliberately preserved.

import { isSilent, reactionText } from "./app-message.ts";
import type { FileTransferManager } from "./files.ts";
import type { GroupFileManager } from "./group-files.ts";
import type { GroupManager } from "./groups.ts";
import { previewOf, type Messenger } from "./messaging.ts";
import type { ChatStorage, ExportData } from "./storage.ts";

export class DataControls {
  constructor(
    private readonly storage: ChatStorage,
    private readonly messenger: Messenger,
    private readonly files: FileTransferManager,
    private readonly groupManager?: GroupManager,
    private readonly groupFiles?: GroupFileManager,
    /** Runs once records are gone, to remove what they pointed at. */
    private readonly afterClear: () => Promise<void> = async () => {},
  ) {}

  async exportData(
    scope: { type: "all" } | { type: "chat"; conversationId: string } = { type: "all" },
  ): Promise<ExportData> {
    const data = await this.storage.exportData(scope);
    // The chat list preview is kept on the chat itself, so it can still hold the
    // words of a disappearing message. Take it from what is exported instead.
    const last = new Map(data.messages.filter((m) => !isSilent(m)).map((message) => [message.conversationId, message]));
    const conversations = data.conversations.map((conversation) => {
      const message = last.get(conversation.id);
      return { ...conversation, lastPreview: message ? previewOf(message) : "" };
    });
    // Releases through 0.13 copied part of the original into the reaction fallback.
    // The original may already be gone, so never rely on finding it here.
    const messages = data.messages.map((m) =>
      m.app?.t === "react" ? { ...m, text: reactionText(m.app.e) } : m,
    );
    return { ...data, conversations, messages };
  }

  async exportJSON(
    scope: { type: "all" } | { type: "chat"; conversationId: string } = { type: "all" },
  ): Promise<string> {
    return `${JSON.stringify(await this.exportData(scope), null, 2)}\n`;
  }

  async clearConversation(conversationId: string): Promise<void> {
    if (conversationId.startsWith("grp:")) {
      await this.groupFiles?.cancelForGroup(conversationId);
      await this.groupManager?.clearGroup(conversationId);
      return;
    }
    await this.files.cancelForConversation(conversationId);
    await this.messenger.clearConversation(conversationId);
    await this.afterClear();
  }

  async clearAll(): Promise<void> {
    await this.files.cancelAll();
    await this.groupFiles?.cancelAll();
    await this.groupManager?.clearAll();
    await this.messenger.clearAll();
    await this.afterClear();
  }
}

/** Browser download helper; object URLs are revoked after the click. */
export function downloadBlob(filename: string, blob: Blob, keepUrlMs = 1_000): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), keepUrlMs);
}

export function downloadJSON(filename: string, json: string): void {
  downloadBlob(filename, new Blob([json], { type: "application/json" }));
}
