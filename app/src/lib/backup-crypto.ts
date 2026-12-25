// Export files locked with a passphrase. The file says how its key was made, so it opens on
// any device; everything else about it, the kind of export included, is inside the encryption.

import { KDF_ITERATIONS, KDF_ITERATIONS_MAX, passphraseKey, WrongPassphrase } from "./passphrase.ts";

const APP = "lanchat-encrypted";

interface EncryptedFile {
  app: typeof APP;
  version: 1;
  kdf: { name: "PBKDF2-SHA256"; iterations: number; salt: string };
  cipher: "AES-256-GCM";
  iv: string;
  data: string;
}

function toBase64(bytes: Uint8Array): string {
  let text = "";
  // In pieces: a call takes only so many arguments.
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

function fromBase64(text: unknown): Uint8Array<ArrayBuffer> {
  if (typeof text !== "string") throw new Error("damaged");
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** What the key depends on is authenticated too. */
const header = (kdf: EncryptedFile["kdf"]) => new TextEncoder().encode(JSON.stringify([APP, 1, kdf.name, kdf.iterations, kdf.salt]));

export async function encryptBackup(json: string, passphrase: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const kdf = { name: "PBKDF2-SHA256" as const, iterations: KDF_ITERATIONS, salt: toBase64(salt) };
  const key = await passphraseKey(passphrase, salt, kdf.iterations);
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: header(kdf) }, key, new TextEncoder().encode(json));
  const file: EncryptedFile = { app: APP, version: 1, kdf, cipher: "AES-256-GCM", iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
  return `${JSON.stringify(file)}\n`;
}

/** Cheap: looks only at the start, where these files name themselves. */
export function isEncryptedBackup(text: string): boolean {
  return /^\s*\{\s*"app"\s*:\s*"lanchat-encrypted"/.test(text.slice(0, 200));
}

/** Throws WrongPassphrase, or a message for the person when the file itself is no good. */
export async function decryptBackup(text: string, passphrase: string): Promise<string> {
  let file: EncryptedFile;
  let salt, iv, data;
  try {
    file = JSON.parse(text) as EncryptedFile;
    if (file.version !== 1 || file.kdf.name !== "PBKDF2-SHA256" || file.cipher !== "AES-256-GCM") throw new Error("unknown");
    const { iterations } = file.kdf;
    if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > KDF_ITERATIONS_MAX) throw new Error("unknown");
    salt = fromBase64(file.kdf.salt);
    iv = fromBase64(file.iv);
    data = fromBase64(file.data);
  } catch {
    throw new Error("This encrypted file is damaged, or was made by a newer version.");
  }
  const key = await passphraseKey(passphrase, salt, file.kdf.iterations);
  try {
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: header(file.kdf) }, key, data));
  } catch {
    // A changed file and a wrong passphrase look the same from here.
    throw new WrongPassphrase();
  }
}
