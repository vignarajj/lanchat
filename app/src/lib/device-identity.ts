import type { IDBPDatabase } from "idb";
import type { LanChatDB } from "./db.ts";
import { vaultFor } from "./history-vault.ts";
import type { MessageRecord } from "./storage.ts";
import type { GroupMessageFrame, MessageFrame } from "./wire.ts";

type Proof = NonNullable<MessageRecord["proof"]>;
type ChatFrame = MessageFrame | GroupMessageFrame;
const algorithm = { name: "ECDSA", hash: "SHA-256" };
const encoder = new TextEncoder();
const encode = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const decode = (data: string) => Uint8Array.from(atob(data), c => c.charCodeAt(0));

// Parsers normalize optional fields and object property order. Sign the complete
// logical message, independent of piece boundaries and the forwarding member.
function payload(kind: ChatFrame["kind"], room: string, m: MessageRecord | ChatFrame) {
  return encoder.encode(JSON.stringify([
    "lanchat.chat.v1", kind, room, m.conversationId, "sender" in m ? m.sender : m.senderId,
    m.id, m.seq, kind === "group-msg" && "relaySeq" in m ? m.relaySeq ?? 0 : null, m.text, m.rich, m.link, m.sticker, m.app,
    "ttl" in m ? m.ttl : null, "timer" in m ? m.timer : null,
    "timerVersion" in m ? m.timerVersion : null,
  ], (_, v) => v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v));
}

export interface DeviceInfo { key: string; code: string; verified: boolean; previousKey?: string }

export class DeviceIdentity {
  private readonly known = new Map<string, DeviceInfo>();
  private constructor(private db: IDBPDatabase<LanChatDB>, private pair: CryptoKeyPair, readonly key: string) {}

  static async open(db: IDBPDatabase<LanChatDB>) {
    const { signer } = vaultFor(db);
    const key = encode(await crypto.subtle.exportKey("raw", signer.publicKey));
    const identity = new DeviceIdentity(db, signer, key);
    const tx = db.transaction("contacts");
    let cursor = await tx.store.openCursor();
    while (cursor) {
      // Keep badges for historical messages even when their authors are offline.
      if (cursor.value.verified) identity.known.set(cursor.key, { ...cursor.value, code: "" });
      cursor = await cursor.continue();
    }
    return identity;
  }

  private async sign(data: Uint8Array<ArrayBuffer>): Promise<Proof> {
    return { key: this.key, signature: encode(await crypto.subtle.sign(algorithm, this.pair.privateKey, data)) };
  }

  private async valid(proof: Proof, data: Uint8Array<ArrayBuffer>) {
    try {
      if (typeof proof?.key !== "string" || proof.key.length !== 88 ||
          typeof proof.signature !== "string" || proof.signature.length !== 88) return false;
      const raw = decode(proof.key);
      if (raw.length !== 65 || raw[0] !== 4 || encode(raw.buffer) !== proof.key) return false;
      const publicKey = await crypto.subtle.importKey("raw", raw, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      return await crypto.subtle.verify(algorithm, publicKey, decode(proof.signature), data);
    } catch { return false; }
  }

  // Binding includes both fresh connection IDs and the WebRTC certificate fingerprints, in sender order.
  async introduction(room: string, from: string, to: string, binding: string) {
    const proof = await this.sign(encoder.encode(JSON.stringify(["lanchat.link.v1", room, from, to, binding])));
    return JSON.stringify({ kind: "device-proof", proof });
  }

  async authenticate(data: string, room: string, from: string, to: string, binding: string): Promise<DeviceInfo> {
    if (data.length > 512 || !binding || from === to) throw new Error("Invalid device introduction");
    const { kind, proof } = JSON.parse(data);
    const bytes = encoder.encode(JSON.stringify(["lanchat.link.v1", room, from, to, binding]));
    if (kind !== "device-proof" || !await this.valid(proof, bytes)) throw new Error("Invalid device proof");
    const key = proof.key as string;
    const pair = [[from, key], [to, this.key]].sort((a, b) => a[0]! < b[0]! ? -1 : 1);
    const hash = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(["lanchat.compare.v1", pair])));
    const code = [...new Uint8Array(hash).slice(0, 16)].map(n => n.toString(16).padStart(2, "0")).join("").toUpperCase().match(/.{4}/g)!.join(" ");
    const tx = this.db.transaction("contacts", "readwrite");
    const saved = await tx.store.get(from);
    if (!saved) await tx.store.add({ key, verified: false }, from);
    await tx.done;
    if (saved && saved.key !== key) {
      // The old pin stays in force until the user compares this exact new code.
      this.known.set(from, { key, code, verified: false, previousKey: saved.key });
      throw new Error("Device key changed");
    }
    const info = { key, code, verified: saved?.verified === true };
    this.known.set(from, info);
    return info;
  }

  contacts() { return Object.fromEntries(this.known); }

  async confirm(id: string, code: string) {
    const info = this.known.get(id);
    if (!info || !code || info.code !== code) throw new Error("Compare the current codes first");
    const tx = this.db.transaction("contacts", "readwrite");
    const saved = await tx.store.get(id);
    if (saved?.key !== (info.previousKey ?? info.key)) throw new Error("Device key changed");
    await tx.store.put({ key: info.key, verified: true }, id);
    await tx.done;
    this.known.set(id, { key: info.key, code, verified: true });
    return !!info.previousKey;
  }

  async forget(id: string) {
    const info = this.known.get(id);
    if (!info || info.previousKey) return;
    const tx = this.db.transaction("contacts", "readwrite");
    const saved = await tx.store.get(id);
    if (saved?.key !== info.key) throw new Error("Device key changed");
    await tx.store.put({ key: info.key, verified: false }, id);
    await tx.done;
    this.known.set(id, { ...info, verified: false });
  }

  /** Shows the server this browser holds the key it names (rejoin PIN). */
  prove(text: string) {
    return this.sign(encoder.encode(text));
  }

  signMessage(kind: ChatFrame["kind"], room: string, message: MessageRecord) {
    return this.sign(payload(kind, room, message));
  }

  async accepts(frame: ChatFrame) {
    const proof = frame.proof;
    if (!proof) return false;
    const saved = await this.db.get("contacts", frame.sender);
    if (!saved || saved.key !== proof.key) return false;
    return this.valid(proof, payload(frame.kind, frame.room, frame));
  }
}
