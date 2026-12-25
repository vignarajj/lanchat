// Local chat content only. Routing fields remain indexable. Never wait for
// Web Crypto inside an IDB transaction (the browser may already have committed it).
import type { IDBPDatabase } from "idb";
import type { LanChatDB } from "./db.ts";
import type { Conversation, GroupRecord, MessageRecord } from "./storage.ts";

type Database = IDBPDatabase<LanChatDB>;
type Box = { iv: Uint8Array<ArrayBuffer>; bytes: ArrayBuffer };
export type MessageRow = MessageRecord & { sealed?: Box };
type Summary = Partial<Conversation> | Partial<GroupRecord>;
type SummaryRow = Summary & { draftBox?: Box; previewBox?: Box };
const enc = new TextEncoder();
const dec = new TextDecoder();
const vaults = new WeakMap<Database, HistoryVault>();

export function vaultFor(db: Database): HistoryVault {
  const vault = vaults.get(db);
  if (!vault) throw new Error("Encrypted history is unavailable");
  return vault;
}

export class HistoryVault {
  constructor(private key: CryptoKey) {}

  private async seal(context: unknown[], data: unknown): Promise<Box> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const additionalData = enc.encode(JSON.stringify(["lanchat-history-1", ...context]));
    const bytes = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, this.key, enc.encode(JSON.stringify(data)));
    return { iv, bytes };
  }

  private async read(context: unknown[], box: Box) {
    const additionalData = enc.encode(JSON.stringify(["lanchat-history-1", ...context]));
    const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: box.iv, additionalData }, this.key, box.bytes);
    return JSON.parse(dec.decode(clear));
  }

  private context(m: MessageRecord) {
    return ["messages", m.id, m.conversationId, m.direction, m.senderId, m.authorId ?? null, m.seq];
  }

  async message(m: MessageRecord): Promise<MessageRow> {
    const { text, rich, sticker, link, app, proof, ...meta } = m;
    const sealed = await this.seal(this.context(m), { text, rich, sticker, link, app, proof });
    const row: MessageRow = { ...meta, text: "", sealed };
    return row;
  }

  async openMessage(row: MessageRow): Promise<MessageRecord> {
    const { sealed, ...meta } = row;
    if (!sealed) {
      if (row.expired && row.text === "") return meta;
      throw new Error("Missing encrypted message");
    }
    return { ...meta, ...await this.read(this.context(meta), sealed) };
  }

  async summary<T extends Summary>(table: string, id: string, value: T): Promise<T> {
    const row: SummaryRow = { ...value };
    if (value.draft !== undefined) {
      row.draftBox = await this.seal([table, id, "draft"], value.draft);
      row.draft = "";
    }
    if (value.lastPreview !== undefined) {
      row.previewBox = await this.seal([table, id, "preview"], value.lastPreview);
      row.lastPreview = "";
    }
    return row as T;
  }

  async openSummary<T extends Conversation | GroupRecord>(table: string, row: T): Promise<T> {
    const { draftBox, previewBox, ...meta } = row as T & SummaryRow;
    if (!draftBox || !previewBox) throw new Error("Missing encrypted conversation");
    return {
      ...meta, draft: await this.read([table, row.id, "draft"], draftBox),
      lastPreview: await this.read([table, row.id, "preview"], previewBox),
    } as T;
  }
}

// The v7 upgrade creates the store and a one-time bootstrap marker. Losing
// keys later must never silently replace them or overwrite encrypted rows.
export async function prepareVault(db: Database): Promise<void> {
  let keys = await db.get("keys", "device");
  if (!keys) {
    if (!await db.get("keys", "bootstrap")) {
      // Another tab may have completed bootstrap between the two reads.
      if (!await db.get("keys", "device")) throw new Error("Local device keys missing");
      return prepareVault(db);
    }
    const candidate = {
      history: await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]),
      sender: await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]),
    };
    const tx = db.transaction("keys", "readwrite");
    keys = await tx.store.get("device");
    if (!keys) {
      keys = candidate;
      await tx.store.put(keys, "device");
      await tx.store.delete("bootstrap");
    }
    await tx.done;
  }
  if (keys === true) throw new Error("Invalid device keys");
  const vault = new HistoryVault(keys.history);
  if (!await db.get("keys", "sealed")) {
    // Existing v6 clients have closed before upgrade. Work in bounded batches,
    // and recheck before writing in case another new tab migrated first.
    for (const table of ["messages", "conversations", "groups"] as const) {
      if (!db.objectStoreNames.contains(table)) continue;
      let range: IDBKeyRange | undefined;
      for (;;) {
        const batch = await db.getAll(table, range, 32);
        if (!batch.length) break;
        range = IDBKeyRange.lowerBound(batch.at(-1)!.id, true);
        const pending = batch.filter((r) => !("sealed" in r || "draftBox" in r || "expired" in r && r.expired));
        if (!pending.length) continue;
        const rows = await Promise.all(pending.map((r) => "conversationId" in r
          ? vault.message(r) : vault.summary(table, r.id, r)));
        const tx = db.transaction(table, "readwrite");
        for (const row of rows) {
          const existing = await tx.store.get(row.id);
          if (existing && !("sealed" in existing || "draftBox" in existing || "expired" in existing && existing.expired))
            await tx.store.put(row);
        }
        await tx.done;
      }
    }
    await db.put("keys", true, "sealed");
  }
  vaults.set(db, vault);
}
