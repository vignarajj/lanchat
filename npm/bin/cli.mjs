// What the `lanchat` command does, apart from doing it: given the words typed and where things are, say what
// to run. Kept free of side effects so it can be tested; bin/lanchat.mjs carries the result out.
//
// Shipped as plain JavaScript on purpose: Node does not strip types from files inside node_modules.

import { homedir } from "node:os";
import path from "node:path";

const MIN_NODE = 26;
const SERVICE_COMMANDS = ["install", "status", "logs", "uninstall"];

export const HELP = `LAN Chat: private chat on your own Wi-Fi. No cloud.

  lanchat                     start the server (stop it with Ctrl+C)
  lanchat admin <command>     the admin passcode and settings, for example: lanchat admin status, lanchat admin set-passcode
  lanchat service install     keep it running: starts at login, comes back by itself (needs a global install)
  lanchat service status|logs|uninstall
  lanchat where               show the folders that hold your data and certificates
  lanchat --version

Your data and certificates are kept in ~/.lanchat (set LANCHAT_HOME to use another folder; DATA_DIR and
CERT_DIR still win if you set them). Other settings (PORT, ONE_USER_PER_IP, LINK_PREVIEWS, ROOM_DISCOVERY,
AI_ORIGINS) are read from the environment. Steps and what to check: https://github.com/vignarajj/lanchat
`;

/** The folder that holds this person's data and certificates. */
export function homeFolder(env, userHome = homedir()) {
  return path.resolve(env.LANCHAT_HOME || path.join(userHome, ".lanchat"));
}

/** The environment the server runs with: the person's own settings, plus folders that outlive an upgrade. */
export function serverEnv(env, ctx) {
  const home = homeFolder(env, ctx.userHome);
  return {
    ...env,
    DATA_DIR: env.DATA_DIR || path.join(home, "data"),
    CERT_DIR: env.CERT_DIR || path.join(home, "certs"),
    LANCHAT_VERSION: ctx.version,
  };
}

/**
 * @param {string[]} argv the words after `lanchat`
 * @param {Record<string, string | undefined>} env
 * @param {{ pkgRoot: string, version: string, nodeVersion: string, execPath: string, userHome?: string }} ctx
 */
export function plan(argv, env, ctx) {
  const [word, ...rest] = argv;

  if (word === "--version" || word === "-v" || word === "version") return { kind: "text", text: `${ctx.version}\n` };
  if (word === "--help" || word === "-h" || word === "help") return { kind: "text", text: HELP };

  const major = Number(ctx.nodeVersion.split(".")[0]);
  if (!(major >= MIN_NODE)) {
    return {
      kind: "error",
      code: 1,
      message: `LAN Chat needs Node.js ${MIN_NODE} or newer; this is ${ctx.nodeVersion}. Install a newer Node (https://nodejs.org) and run it again.`,
    };
  }

  const home = homeFolder(env, ctx.userHome);
  const childEnv = serverEnv(env, ctx);

  if (word === "where") {
    return {
      kind: "text",
      text: `Program   ${ctx.pkgRoot}\nHome      ${home}\nData      ${childEnv.DATA_DIR}\nCertificates  ${childEnv.CERT_DIR}\n`,
    };
  }

  if (word === undefined || word === "start") {
    return {
      kind: "run",
      needs: ["bash", "openssl", "curl"],
      folders: [childEnv.DATA_DIR, childEnv.CERT_DIR],
      command: "bash",
      args: [path.join(ctx.pkgRoot, "scripts", "run-server.sh")],
      cwd: ctx.pkgRoot,
      env: childEnv,
      note: `LAN Chat ${ctx.version}. Data and certificates are in ${home}.\nWhen it says it is listening, open https://${env.LANCHAT_HOSTNAME || "localhost"}:${env.PORT || 8443}/admin on this computer.`,
    };
  }

  if (word === "admin") {
    return {
      kind: "run",
      needs: [],
      folders: [childEnv.DATA_DIR],
      command: ctx.execPath,
      args: [path.join(ctx.pkgRoot, "server.mjs"), "admin", ...rest],
      cwd: ctx.pkgRoot,
      env: childEnv,
    };
  }

  if (word === "service") {
    const sub = rest[0];
    if (!sub || !SERVICE_COMMANDS.includes(sub) || rest.length > 1) {
      return { kind: "error", code: 2, message: `Use: lanchat service ${SERVICE_COMMANDS.join("|")}` };
    }
    // `npx` unpacks into a cache that is cleaned up; a service must point at a place that stays.
    if (sub === "install" && /[\\/]_npx[\\/]/.test(ctx.pkgRoot)) {
      return {
        kind: "error",
        code: 1,
        message: "A service needs a program that stays where it is. Install it once with `npm install -g lanchat-wifi`, then run `lanchat service install`.",
      };
    }
    return {
      kind: "run",
      needs: ["bash", "openssl", "curl"],
      folders: [childEnv.DATA_DIR, childEnv.CERT_DIR],
      command: "bash",
      args: [path.join(ctx.pkgRoot, "scripts", "service.sh"), sub],
      cwd: ctx.pkgRoot,
      env: childEnv,
    };
  }

  return { kind: "error", code: 2, message: `Unknown command "${word}". Try: lanchat --help` };
}
