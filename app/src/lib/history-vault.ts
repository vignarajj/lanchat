// Everything this browser keeps about chats is sealed with one content key: message
// bodies, drafts, previews, file names and bytes, statuses, stickers and notes. Ids, times and
// states stay readable, because the database is searched by them.
//
// The content key is stored wrapped. Without an app lock a key held by the browser unwraps
// it. With an app lock only the passphrase does, so turning the lock on or off re-wraps one
// small record and never rewrites the chats.
//
// Never wait for Web Crypto inside an IndexedDB transaction: it may have committed already.
import type { IDBPDatabase } from "idb";
import type { LanChatDB } from "./db.ts";
import { KDF_ITERATIONS, KDF_ITERATIONS_MAX, passphraseKey, WrongPassphrase } from "./passphrase.ts";
import type { Conversation, CustomSticker, FileRecord, GroupRecord, MessageRecord, StatusRecord } from "./storage.ts";

type Database = IDBPDatabase<LanChatDB>;
type Bytes = Uint8Array<ArrayBuffer>;
/** `v` is absent on boxes sealed by the v7 key, which the v8 upgrade replaces. */
export type Box = { v?: 2; iv: Bytes; bytes: ArrayBuffer };
/** Sealed file bytes stay a Blob, so listing a chat's files does not read them. */
type BlobBox = { v: 2; iv: Bytes; data: Blob };

export type MessageRow = MessageRecord & { sealed?: Box };
export type FileRow = FileRecord & { sealed?: Box; sealedBlob?: BlobBox };
export type StatusRow = Omit<StatusRecord, "blob"> & { blob?: Blob; sealed?: Box; sealedBlob?: BlobBox };
export type StickerRow = CustomSticker & { sealed?: Box };
type Summary = Partial<Conversation> | Partial<GroupRecord>;
type SummaryRow = Summary & { draftBox?: Box; previewBox?: Box; aboutBox?: Box; photoBox?: Box };
/** What people wrote or chose in a conversation or group, and the box each goes in. */
const SUMMARY_FIELDS = [["draft", "draftBox", "draft"], ["lastPreview", "previewBox", "preview"], ["about", "aboutBox", "about"], ["photo", "photoBox", "photo"]] as const;

/** The content key, wrapped by a key the browser holds or by one made from the passphrase. */
export type ContentKeyRecord =
  | { mode: "device"; kek: CryptoKey; iv: Bytes; wrapped: ArrayBuffer }
  | { mode: "passphrase"; salt: Bytes; iterations: number; iv: Bytes; wrapped: ArrayBuffer };

/** The key that signs messages. `sender` is the v7 form, which cannot be sealed. */
export interface DeviceKeyRecord {
  history?: CryptoKey;
  sender?: CryptoKeyPair;
  signer?: { publicKey: ArrayBuffer; box: Box };
}

/** Asks the person for the passphrase; `attempt` says whether it was right. */
export type Unlock = (attempt: (passphrase: string) => Promise<boolean>) => Promise<void>;

const enc = new TextEncoder();
const dec = new TextDecoder();
const ECDSA = { name: "ECDSA", namedCurve: "P-256" } as const;
const WRAP_CONTEXT = enc.encode("lanchat-content-key-1");
const vaults = new WeakMap<Database, HistoryVault>();

export function vaultFor(db: Database): HistoryVault {
  const vault = vaults.get(db);
  if (!vault) throw new Error("Encrypted history is unavailable");
  return vault;
}

const aes = (iv: Bytes, additionalData: Bytes) => ({ name: "AES-GCM", iv, additionalData });
const context = (parts: unknown[], v: 2 | undefined): Bytes => enc.encode(JSON.stringify([v === 2 ? "lanchat-content-2" : "lanchat-history-1", ...parts]));

export class HistoryVault {
  /** Set while the v8 upgrade still has boxes under the old key to read. */
  legacy: CryptoKey | undefined;
  signer!: CryptoKeyPair;

  constructor(private readonly key: CryptoKey) {}

  async sealBytes(parts: unknown[], data: Bytes): Promise<{ v: 2; iv: Bytes; bytes: ArrayBuffer }> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    return { v: 2, iv, bytes: await crypto.subtle.encrypt(aes(iv, context(parts, 2)), this.key, data) };
  }

  async openBytes(parts: unknown[], box: Box): Promise<ArrayBuffer> {
    const key = box.v === 2 ? this.key : this.legacy;
    if (!key) throw new Error("This record was sealed with a key that is gone");
    return crypto.subtle.decrypt(aes(box.iv, context(parts, box.v)), key, box.bytes);
  }

  /** One numbered block of a large file. The nonce is the caller's, and must never repeat. */
  async block(op: "encrypt" | "decrypt", parts: unknown[], iv: Bytes, data: Bytes): Promise<Bytes> {
    return new Uint8Array(await crypto.subtle[op](aes(iv, context(parts, 2)), this.key, data));
  }

  async seal(parts: unknown[], data: unknown): Promise<Box> {
    return this.sealBytes(parts, enc.encode(JSON.stringify(data)));
  }

  async open(parts: unknown[], box: Box) {
    return JSON.parse(dec.decode(await this.openBytes(parts, box)));
  }

  private async sealBlob(parts: unknown[], blob: Blob): Promise<BlobBox> {
    const { v, iv, bytes } = await this.sealBytes(parts, new Uint8Array(await blob.arrayBuffer()));
    return { v, iv, data: new Blob([bytes]) };
  }

  private async openBlob(parts: unknown[], box: BlobBox, type: string): Promise<Blob> {
    return new Blob([await this.openBytes(parts, { v: 2, iv: box.iv, bytes: await box.data.arrayBuffer() })], { type });
  }

  private context(m: MessageRecord) {
    return ["messages", m.id, m.conversationId, m.direction, m.senderId, m.authorId ?? null, m.seq];
  }

  async message(m: MessageRecord): Promise<MessageRow> {
    const { text, rich, sticker, link, app, proof, ...meta } = m;
    const sealed = await this.seal(this.context(m), { text, rich, sticker, link, app, proof });
    return { ...meta, text: "", sealed };
  }

  async openMessage(row: MessageRow): Promise<MessageRecord> {
    const { sealed, ...meta } = row;
    if (!sealed) {
      if (row.expired && row.text === "") return meta;
      throw new Error("Missing encrypted message");
    }
    return { ...meta, ...await this.open(this.context(meta), sealed) };
  }

  async summary<T extends Summary>(table: string, id: string, value: T): Promise<T> {
    const row = { ...value } as Record<string, unknown>;
    for (const [field, box, label] of SUMMARY_FIELDS) {
      if (!(field in row)) continue;
      // Cleared, in a patch: the box of the old value must go too.
      if (row[field] === undefined) row[box] = undefined;
      else {
        row[box] = await this.seal([table, id, label], row[field]);
        row[field] = "";
      }
    }
    return row as T;
  }

  async openSummary<T extends Conversation | GroupRecord>(table: string, row: T): Promise<T> {
    const boxes = row as T & SummaryRow;
    if (!boxes.draftBox || !boxes.previewBox) throw new Error("Missing encrypted conversation");
    const meta = stripBoxes(row) as Record<string, unknown>;
    for (const [field, box, label] of SUMMARY_FIELDS) {
      if (boxes[box]) meta[field] = await this.open([table, row.id, label], boxes[box]);
    }
    return meta as unknown as T;
  }

  /** The name and the bytes are sealed; size, type and state are needed without the key's help. */
  async file(file: FileRecord): Promise<FileRow> {
    const { blob, saved: _derived, ...meta } = file;
    return {
      ...meta, name: "", sealed: await this.seal(["files", file.id, "name"], file.name),
      ...(blob ? { sealedBlob: await this.sealBlob(["files", file.id, "bytes"], blob) } : {}),
    };
  }

  async openFile(row: FileRow): Promise<FileRecord> {
    const { sealed, sealedBlob, ...meta } = row;
    if (!sealed) throw new Error("Missing encrypted file details");
    return { ...meta, name: await this.open(["files", row.id, "name"], sealed), ...(sealedBlob ? { saved: true } : {}) };
  }

  async fileBlob(row: FileRow): Promise<Blob | undefined> {
    return row.sealedBlob && this.openBlob(["files", row.id, "bytes"], row.sealedBlob, row.type);
  }

  async status(status: StatusRecord): Promise<StatusRow> {
    const { blob, ...meta } = status;
    const parts = ["statuses", status.authorId, status.id];
    return { ...meta, caption: "", sealed: await this.seal([...parts, "caption"], status.caption), sealedBlob: await this.sealBlob([...parts, "picture"], blob) };
  }

  async openStatus(row: StatusRow): Promise<StatusRecord> {
    const { sealed, sealedBlob, ...meta } = row;
    if (!sealed || !sealedBlob) throw new Error("Missing encrypted status");
    const parts = ["statuses", row.authorId, row.id];
    return { ...meta, caption: await this.open([...parts, "caption"], sealed), blob: await this.openBlob([...parts, "picture"], sealedBlob, row.mime) };
  }

  async sticker(sticker: CustomSticker): Promise<StickerRow> {
    return { ...sticker, data: "", sealed: await this.seal(["stickers", sticker.id], sticker.data) };
  }

  async openSticker(row: StickerRow): Promise<CustomSticker> {
    const { sealed, ...meta } = row;
    if (!sealed) throw new Error("Missing encrypted sticker");
    return { ...meta, data: await this.open(["stickers", row.id], sealed) };
  }
}

// ---------- the content key ----------

async function wrap(raw: Bytes, passphrase: string | null): Promise<ContentKeyRecord> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  if (passphrase === null) {
    const kek = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    return { mode: "device", kek, iv, wrapped: await crypto.subtle.encrypt(aes(iv, WRAP_CONTEXT), kek, raw) };
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const kek = await passphraseKey(passphrase, salt, KDF_ITERATIONS);
  return { mode: "passphrase", salt, iterations: KDF_ITERATIONS, iv, wrapped: await crypto.subtle.encrypt(aes(iv, WRAP_CONTEXT), kek, raw) };
}

async function unwrap(record: ContentKeyRecord, passphrase: string | null): Promise<Bytes> {
  if (record.mode === "passphrase" && record.iterations > KDF_ITERATIONS_MAX) throw new Error("Invalid app lock");
  const kek = record.mode === "device" ? record.kek : await passphraseKey(passphrase ?? "", record.salt, record.iterations);
  try {
    return new Uint8Array(await crypto.subtle.decrypt(aes(record.iv, WRAP_CONTEXT), kek, record.wrapped));
  } catch (error) {
    if (record.mode === "passphrase") throw new WrongPassphrase();
    throw error;
  }
}

const contentKey = (raw: Bytes) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);

export async function hasLock(db: Database): Promise<boolean> {
  return ((await db.get("keys", "content")) as ContentKeyRecord | undefined)?.mode === "passphrase";
}

/** Turn the app lock on, change its passphrase, or (null) turn it off. `current` is needed when it is on. */
export async function changeLock(db: Database, current: string | null, next: string | null): Promise<void> {
  const record = (await db.get("keys", "content")) as ContentKeyRecord | undefined;
  if (!record) throw new Error("Local content key missing");
  const raw = await unwrap(record, current);
  const replacement = await wrap(raw, next);
  raw.fill(0);
  const tx = db.transaction("keys", "readwrite");
  const latest = (await tx.store.get("content")) as ContentKeyRecord | undefined;
  // Another tab changed it while this one was working: its passphrase is the one that counts.
  const same = latest && latest.iv.every((byte, i) => byte === record.iv[i]);
  if (same) await tx.store.put(replacement, "content");
  await tx.done;
  if (!same) throw new Error("The app lock was changed in another tab. Try again.");
}

async function openVault(db: Database, unlock: Unlock | undefined): Promise<HistoryVault> {
  const record = (await db.get("keys", "content")) as ContentKeyRecord | undefined;
  if (!record) {
    // The upgrade leaves this marker once. Losing the key later must never replace it
    // silently: that would strand every sealed record.
    if (!await db.get("keys", "new-content")) {
      if (!await db.get("keys", "content")) throw new Error("Local content key missing");
      return openVault(db, unlock);
    }
    const raw = crypto.getRandomValues(new Uint8Array(32));
    const candidate = await wrap(raw, null);
    raw.fill(0);
    const tx = db.transaction("keys", "readwrite");
    if (!await tx.store.get("content")) {
      await tx.store.put(candidate, "content");
      await tx.store.delete("new-content");
    }
    await tx.done;
    return openVault(db, unlock);
  }
  if (record.mode === "device") {
    const raw = await unwrap(record, null);
    const key = await contentKey(raw);
    raw.fill(0);
    return new HistoryVault(key);
  }
  if (!unlock) throw new Error("Locked");
  let key: CryptoKey | undefined;
  await unlock(async (passphrase) => {
    try {
      // Read again: the passphrase may have been changed in another tab since.
      const latest = ((await db.get("keys", "content")) as ContentKeyRecord | undefined) ?? record;
      const raw = await unwrap(latest, passphrase);
      key = await contentKey(raw);
      raw.fill(0);
      return true;
    } catch (error) {
      if (error instanceof WrongPassphrase) return false;
      throw error;
    }
  });
  if (!key) throw new Error("Locked");
  return new HistoryVault(key);
}

async function openSigner(db: Database, vault: HistoryVault): Promise<void> {
  let record = (await db.get("keys", "device")) as DeviceKeyRecord | undefined;
  if (!record) {
    if (!await db.get("keys", "bootstrap")) {
      // Another tab may have finished between the two reads.
      if (!await db.get("keys", "device")) throw new Error("Local device keys missing");
      return openSigner(db, vault);
    }
    const pair = await crypto.subtle.generateKey(ECDSA, true, ["sign", "verify"]);
    const secret = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
    const candidate: DeviceKeyRecord = {
      signer: { publicKey: await crypto.subtle.exportKey("raw", pair.publicKey), box: await vault.sealBytes(["signer"], secret) },
    };
    secret.fill(0);
    const tx = db.transaction("keys", "readwrite");
    record = (await tx.store.get("device")) as DeviceKeyRecord | undefined;
    if (!record) {
      record = candidate;
      await tx.store.put(candidate, "device");
      await tx.store.delete("bootstrap");
    }
    await tx.done;
  }
  vault.legacy = record.history;
  if (record.signer) {
    vault.signer = {
      publicKey: await crypto.subtle.importKey("raw", record.signer.publicKey, ECDSA, true, ["verify"]),
      privateKey: await crypto.subtle.importKey("pkcs8", await vault.openBytes(["signer"], record.signer.box), ECDSA, false, ["sign"]),
    };
  } else if (record.sender) {
    // Made by v7, which kept it as a browser key that cannot be taken out and sealed. Replacing it
    // would make everyone who verified this device compare codes again.
    vault.signer = record.sender;
  } else throw new Error("Invalid device keys");
}

// ---------- upgrade to v8 ----------

type Row = { id?: string; authorId?: string; sealed?: Box; draftBox?: Box; expired?: boolean };
const isCurrent = (row: Row): boolean => row.expired === true || (row.sealed ?? row.draftBox)?.v === 2;

const failed = (error: unknown, ...names: string[]): boolean => names.includes((error as { name?: string } | null)?.name ?? "");

/** An older sealed record that no longer opens is damaged. Its place in the chat is kept. */
async function opened<T>(read: () => Promise<T>, damaged: () => T): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (failed(error, "OperationError")) return damaged();
    throw error;
  }
}

/** The bytes as stored, or nothing when the browser has lost them. One lost file must not keep every chat shut. */
async function readable(blob: Blob | undefined): Promise<Blob | undefined> {
  for (let attempt = 0; blob; attempt++) {
    try {
      return new Blob([await blob.arrayBuffer()], { type: blob.type });
    } catch (error) {
      if (!failed(error, "NotFoundError", "NotReadableError")) throw error;
      if (attempt === 2) return undefined;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  return undefined;
}

async function sealAll(db: Database, vault: HistoryVault): Promise<void> {
  const plans = [
    { table: "messages", batch: 32, seal: async (r: MessageRow) => vault.message(r.sealed ? await opened(() => vault.openMessage(r), () => ({ ...without(r, "sealed"), text: "This message could not be read." })) : r) },
    { table: "conversations", batch: 32, seal: async (r: Conversation & SummaryRow) => vault.summary("conversations", r.id, stripBoxes(r.draftBox ? await opened(() => vault.openSummary("conversations", r), () => r) : r)) },
    { table: "groups", batch: 32, seal: async (r: GroupRecord & SummaryRow) => vault.summary("groups", r.id, stripBoxes(r.draftBox ? await opened(() => vault.openSummary("groups", r), () => r) : r)) },
    // Files are up to 25 MiB each, so one at a time.
    { table: "files", batch: 1, seal: async (r: FileRow) => vault.file({ ...without(r, "blob"), ...(r.blob ? { blob: await readable(r.blob) } : {}) } as FileRecord) },
    { table: "statuses", batch: 1, seal: async (r: StatusRow) => {
      const blob = await readable(r.blob);
      return blob ? vault.status({ ...r, blob } as StatusRecord) : null;
    } },
    { table: "stickers", batch: 8, seal: (r: StickerRow) => vault.sticker(r) },
  ] as const;
  for (const { table, batch, seal } of plans) {
    if (!db.objectStoreNames.contains(table)) continue;
    const keyOf = (row: Row): string => (table === "statuses" ? row.authorId! : row.id!);
    let range: IDBKeyRange | undefined;
    for (;;) {
      const rows = (await db.getAll(table, range, batch)) as Row[];
      if (!rows.length) break;
      range = IDBKeyRange.lowerBound(keyOf(rows.at(-1)!), true);
      const pending = rows.filter((row) => !isCurrent(row));
      if (!pending.length) continue;
      const sealed = await Promise.all(pending.map((row) => (seal as (r: never) => Promise<Row | null>)(row as never)));
      const tx = db.transaction(table, "readwrite");
      for (const [i, row] of sealed.entries()) {
        const key = keyOf(pending[i]!);
        const existing = (await tx.store.get(key)) as Row | undefined;
        // Another new tab may have sealed or removed it meanwhile.
        if (!existing || isCurrent(existing)) continue;
        // A status without its picture cannot be shown.
        if (row) await tx.store.put(row as never);
        else await tx.store.delete(key);
      }
      await tx.done;
    }
  }
}

function without<T extends object, K extends keyof T>(row: T, key: K): Omit<T, K> {
  const { [key]: _gone, ...rest } = row;
  return rest;
}

function stripBoxes<T extends object>(row: T): T {
  const rest = { ...row } as Record<string, unknown>;
  for (const [, box] of SUMMARY_FIELDS) delete rest[box];
  return rest as T;
}

/** Existing older clients have closed before the upgrade. Safe to interrupt: the next open goes on. */
export async function prepareVault(db: Database, unlock?: Unlock): Promise<void> {
  const vault = await openVault(db, unlock);
  await openSigner(db, vault);
  if (!await db.get("keys", "sealed-8")) {
    try {
      await sealAll(db, vault);
    } catch (error) {
      if (!failed(error, "QuotaExceededError")) throw error;
      throw new Error("There is not enough space to finish the upgrade. Your chats are still here. Free some space on this device, then reload.");
    }
    const tx = db.transaction("keys", "readwrite");
    const device = (await tx.store.get("device")) as DeviceKeyRecord | undefined;
    if (device?.history) {
      // Nothing is sealed with it any more, and it would open old copies without the passphrase.
      const { history: _old, ...rest } = device;
      await tx.store.put(rest, "device");
    }
    await tx.store.delete("sealed");
    await tx.store.put(true, "sealed-8");
    await tx.done;
    vault.legacy = undefined;
  }
  vaults.set(db, vault);
}
