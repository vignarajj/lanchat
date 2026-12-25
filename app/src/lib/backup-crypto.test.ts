import { describe, expect, it } from "vitest";
import { decryptBackup, encryptBackup, isEncryptedBackup } from "./backup-crypto.ts";
import { passphraseProblem, WrongPassphrase } from "./passphrase.ts";

const json = `${JSON.stringify({ app: "lanchat", version: 1, text: "secret ✓ ".repeat(20_000) })}\n`;

describe("encrypted backups", () => {
  it("open with their passphrase only, and show nothing without it", async () => {
    const file = await encryptBackup(json, "correct horse battery");
    expect(isEncryptedBackup(file)).toBe(true);
    expect(isEncryptedBackup(json)).toBe(false);
    expect(file).not.toContain("secret");
    expect(await decryptBackup(file, "correct horse battery")).toBe(json);
    await expect(decryptBackup(file, "correct horse")).rejects.toThrow(WrongPassphrase);
    expect(await encryptBackup(json, "correct horse battery")).not.toBe(file);
  });

  it("take the same words typed as composed or separate accents", async () => {
    expect(await decryptBackup(await encryptBackup(json, "caf\u00e9 au lait"), "cafe\u0301 au lait")).toBe(json);
  });

  it("refuse changed files and ones asking for absurd work", async () => {
    const file = JSON.parse(await encryptBackup(json, "correct horse battery"));
    const open = (change: object) => decryptBackup(JSON.stringify({ ...file, ...change }), "correct horse battery");
    await expect(open({ data: `AAAA${file.data.slice(4)}` })).rejects.toThrow();
    await expect(open({ kdf: { ...file.kdf, iterations: 2 ** 31 } })).rejects.toThrow("damaged");
    await expect(open({ kdf: null })).rejects.toThrow("damaged");
    await expect(open({ version: 2 })).rejects.toThrow("newer version");
  });

  it("ask for a passphrase that is long enough and typed twice the same", () => {
    expect(passphraseProblem("short", "short")).toContain("at least");
    expect(passphraseProblem("long enough words", "long enough word")).toContain("differ");
    expect(passphraseProblem("long enough words", "long enough words")).toBe("");
  });
});
