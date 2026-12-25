// A key from a passphrase, shared by the app lock and encrypted backups.

export const PASSPHRASE_MIN = 10;
/** The names password managers keep them under. */
export const LOCK_ACCOUNT = "App lock";
export const EXPORT_ACCOUNT = "Encrypted export";
/** OWASP's figure for PBKDF2 with SHA-256. */
export const KDF_ITERATIONS = 600_000;
/** A file or record asking for more than this is refused, so it cannot freeze the page. */
export const KDF_ITERATIONS_MAX = 5_000_000;

export class WrongPassphrase extends Error {
  constructor() {
    super("That passphrase is not right.");
  }
}

/** Why a new passphrase cannot be used, or "" when it can. */
export function passphraseProblem(passphrase: string, again: string): string {
  if ([...passphrase].length < PASSPHRASE_MIN) return `Use at least ${PASSPHRASE_MIN} characters. A few unrelated words work well.`;
  return passphrase === again ? "" : "The two passphrases differ.";
}

export async function passphraseKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  // The same words typed on another keyboard can arrive composed differently.
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}
