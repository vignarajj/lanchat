import { describe, expect, it } from "vitest";
import { plan, homeFolder, serverEnv, type Context } from "../../npm/bin/cli.mjs";

const ctx: Context = {
  pkgRoot: "/usr/lib/node_modules/lanchat",
  version: "9.9.9",
  nodeVersion: "26.7.0",
  execPath: "/usr/bin/node",
  userHome: "/home/ana",
};

describe("the lanchat command", () => {
  it("keeps data and certificates in the home folder, outside the program", () => {
    expect(homeFolder({}, "/home/ana")).toBe("/home/ana/.lanchat");
    expect(homeFolder({ LANCHAT_HOME: "/srv/chat" }, "/home/ana")).toBe("/srv/chat");
    const env = serverEnv({}, ctx);
    expect(env.DATA_DIR).toBe("/home/ana/.lanchat/data");
    expect(env.CERT_DIR).toBe("/home/ana/.lanchat/certs");
    expect(env.LANCHAT_VERSION).toBe("9.9.9");
  });

  it("lets DATA_DIR and CERT_DIR set by the person win", () => {
    const env = serverEnv({ DATA_DIR: "/d", CERT_DIR: "/c" }, ctx);
    expect([env.DATA_DIR, env.CERT_DIR]).toEqual(["/d", "/c"]);
  });

  it("starts the server through the same script the service uses", () => {
    const result = plan([], {}, ctx);
    expect(result.kind).toBe("run");
    if (result.kind !== "run") return;
    expect(result.command).toBe("bash");
    expect(result.args).toEqual(["/usr/lib/node_modules/lanchat/scripts/run-server.sh"]);
    expect(result.cwd).toBe(ctx.pkgRoot);
    expect(result.needs).toContain("openssl");
    expect(result.folders).toEqual(["/home/ana/.lanchat/data", "/home/ana/.lanchat/certs"]);
    expect(plan(["start"], {}, ctx)).toEqual(result);
  });

  it("passes admin commands to the server with the same data folder", () => {
    const result = plan(["admin", "set-passcode"], {}, ctx);
    expect(result.kind).toBe("run");
    if (result.kind !== "run") return;
    expect(result.command).toBe("/usr/bin/node");
    expect(result.args).toEqual(["/usr/lib/node_modules/lanchat/server.mjs", "admin", "set-passcode"]);
    expect(result.env.DATA_DIR).toBe("/home/ana/.lanchat/data");
  });

  it("runs the service script, but not from an npx cache", () => {
    const result = plan(["service", "install"], {}, ctx);
    expect(result.kind === "run" && result.args).toEqual(["/usr/lib/node_modules/lanchat/scripts/service.sh", "install"]);
    const cached = plan(["service", "install"], {}, { ...ctx, pkgRoot: "/home/ana/.npm/_npx/abc123/node_modules/lanchat" });
    expect(cached.kind).toBe("error");
    expect(cached.kind === "error" && cached.message).toContain("npm install -g");
    // looking at the service is fine from anywhere
    expect(plan(["service", "status"], {}, { ...ctx, pkgRoot: "/home/ana/.npm/_npx/abc123/node_modules/lanchat" }).kind).toBe("run");
  });

  it("refuses a service word it does not know", () => {
    expect(plan(["service"], {}, ctx).kind).toBe("error");
    expect(plan(["service", "explode"], {}, ctx).kind).toBe("error");
    expect(plan(["service", "install", "extra"], {}, ctx).kind).toBe("error");
  });

  it("answers --version, --help and where without starting anything", () => {
    expect(plan(["--version"], {}, ctx)).toEqual({ kind: "text", text: "9.9.9\n" });
    const help = plan(["--help"], {}, ctx);
    expect(help.kind === "text" && help.text).toContain("lanchat service install");
    const where = plan(["where"], {}, ctx);
    expect(where.kind === "text" && where.text).toContain("/home/ana/.lanchat/certs");
  });

  it("says plainly when Node is too old, and when the word is unknown", () => {
    const old = plan([], {}, { ...ctx, nodeVersion: "22.1.0" });
    expect(old.kind === "error" && old.message).toContain("Node.js 26");
    const unknown = plan(["frobnicate"], {}, ctx);
    expect(unknown.kind === "error" && unknown.code).toBe(2);
  });
});
