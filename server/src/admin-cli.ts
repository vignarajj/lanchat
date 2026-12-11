// Admin commands for the server computer (0.9): for a server with no screen,
// and for a forgotten passcode.
//
//   admin status         is a passcode set, and where is the file
//   admin set-passcode   set the first passcode (a forgotten one needs reset)
//   admin reset          erase every admin setting (asks first; --yes to skip)

import { readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { ADMIN_PASSCODE_PATTERN, hashAdminPasscode } from "./admin.ts";
import { AdminStore } from "./admin-store.ts";

const PID_FILE = "server.pid";

/** Written while the server runs, so the commands do not change its file under it. */
export function writePidFile(dir: string): () => void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, PID_FILE);
  writeFileSync(file, `${process.pid}\n`);
  return () => rmSync(file, { force: true });
}

export function serverIsRunning(dir: string): boolean {
  let pid: number;
  try {
    pid = Number(readFileSync(path.join(dir, PID_FILE), "utf8").trim());
  } catch {
    return false;
  }
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export interface AdminCliIo {
  print: (line: string) => void;
  /** Ask a question; `secret` answers are not echoed. */
  ask: (question: string, secret?: boolean) => Promise<string>;
}

export function consoleIo(): AdminCliIo {
  return {
    print: (line) => console.log(line),
    ask: async (question, secret = false) => {
      let muted = false;
      const output = new Writable({
        write(chunk, _encoding, done) {
          if (!muted) process.stdout.write(chunk);
          done();
        },
      });
      const rl = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY });
      const answer = rl.question(question);
      muted = secret;
      try {
        return (await answer).trim();
      } finally {
        rl.close();
        if (secret) process.stdout.write("\n");
      }
    },
  };
}

/** Run one command; the result is the process exit code. */
export async function runAdminCli(args: string[], dir: string, io: AdminCliIo = consoleIo()): Promise<number> {
  const [command, flag] = args;
  if (command === "status") {
    const store = AdminStore.open(dir);
    io.print(`Admin file: ${store.file}`);
    io.print(store.data.passcode ? "A passcode is set." : "No passcode is set yet.");
    return 0;
  }
  if (command !== "set-passcode" && command !== "reset") {
    io.print("Use: admin status | admin set-passcode | admin reset [--yes]");
    return 1;
  }
  if (serverIsRunning(dir)) {
    io.print(`Stop the server first, then run this again. (If it is not running, delete ${path.join(dir, PID_FILE)}.)`);
    return 1;
  }
  if (command === "reset") {
    if (flag !== "--yes") {
      io.print("This erases the admin passcode and every admin setting. It cannot be undone.");
      io.print("Chats in people's browsers are not touched.");
      if ((await io.ask("Type RESET to continue: ")) !== "RESET") {
        io.print("Nothing was changed.");
        return 1;
      }
    }
    // Reset also works on a damaged file, so it does not read it first.
    rmSync(path.join(dir, "admin.json"), { force: true });
    io.print("Reset. Start the server and set a new passcode.");
    return 0;
  }
  const store = AdminStore.open(dir);
  if (store.data.passcode) {
    io.print("A passcode is already set. To replace a forgotten one, use: admin reset");
    return 1;
  }
  const first = await io.ask("New 6-digit passcode: ", true);
  if (!ADMIN_PASSCODE_PATTERN.test(first)) {
    io.print("The passcode must be exactly 6 digits.");
    return 1;
  }
  if ((await io.ask("Again: ", true)) !== first) {
    io.print("Those did not match. Nothing was changed.");
    return 1;
  }
  store.data.passcode = hashAdminPasscode(first);
  store.save();
  io.print("Passcode set.");
  return 0;
}
