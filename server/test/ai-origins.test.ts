// 0.7 phase A: the AI_ORIGINS operator gate. Empty must change nothing; a list
// must append exactly those origins to connect-src; a bad entry must stop the
// server at startup instead of being trimmed.
import { execSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { request } from "node:https";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AI_ORIGINS_MAX, AiOriginsError, parseAiOrigins } from "../src/ai-origins.ts";
import { contentSecurityPolicy, serveStatic } from "../src/index.ts";

const HTML = "<!doctype html><title>LAN Chat</title><div id=app></div>";
const BASE_CONNECT = "connect-src 'self' wss:;";

describe("parseAiOrigins", () => {
  it("is empty (off) for undefined, empty and blank", () => {
    expect(parseAiOrigins(undefined)).toEqual([]);
    expect(parseAiOrigins("")).toEqual([]);
    expect(parseAiOrigins("   ")).toEqual([]);
  });

  it("accepts loopback http and any https origin, normalized", () => {
    expect(parseAiOrigins("http://localhost:11434")).toEqual(["http://localhost:11434"]);
    expect(parseAiOrigins("http://127.0.0.1:11434, https://API.Example.com")).toEqual([
      "http://127.0.0.1:11434",
      "https://api.example.com",
    ]);
    expect(parseAiOrigins("http://[::1]:11434")).toEqual(["http://[::1]:11434"]);
    expect(parseAiOrigins("https://api.example.com:443")).toEqual(["https://api.example.com"]);
  });

  it.each([
    ["a wildcard", "https://*.example.com", /wildcard/],
    ["a bare star", "*", /wildcard/],
    ["a scheme only", "https:", /not a valid origin|origin only|no host/],
    ["no scheme", "api.example.com", /not a valid origin|http/],
    ["ws scheme", "wss://api.example.com", /http:\/\/ or https:\/\//],
    ["a path", "https://api.example.com/v1", /no path/],
    ["a trailing slash", "https://api.example.com/", /no path/],
    ["a query", "https://api.example.com?x=1", /no path/],
    ["a fragment", "https://api.example.com#x", /no path/],
    ["credentials", "https://user:pw@api.example.com", /user name or password/],
    ["plain http off loopback", "http://192.168.1.20:11434", /plain http/],
    ["plain http to a name", "http://ollama.lan", /plain http/],
    ["a policy injection", "https://a.com; script-src *", /not a valid origin|plain origin|origin only|wildcard/],
    ["a stray comma", "https://a.example.com,", /empty entry/],
    ["a double comma", "https://a.example.com,,https://b.example.com", /empty entry/],
  ])("refuses %s", (_name, value, message) => {
    expect(() => parseAiOrigins(value)).toThrow(AiOriginsError);
    expect(() => parseAiOrigins(value)).toThrow(message);
  });

  it("refuses a duplicate, after normalizing", () => {
    expect(() => parseAiOrigins("https://a.example.com,https://A.example.com:443")).toThrow(/listed twice/);
  });

  it("caps the list", () => {
    const many = Array.from({ length: AI_ORIGINS_MAX + 1 }, (_, i) => `https://m${i}.example.com`).join(",");
    expect(() => parseAiOrigins(many)).toThrow(/the limit is/);
    expect(parseAiOrigins(many.split(",").slice(0, AI_ORIGINS_MAX).join(","))).toHaveLength(AI_ORIGINS_MAX);
  });
});

describe("contentSecurityPolicy with AI origins", () => {
  it("is byte-identical to the policy without the setting when the list is empty", () => {
    expect(contentSecurityPolicy(HTML, [])).toBe(contentSecurityPolicy(HTML));
    expect(contentSecurityPolicy(HTML)).toContain(BASE_CONNECT);
    expect(contentSecurityPolicy(HTML)).not.toContain("http://");
  });

  it("appends exactly the listed origins to connect-src and touches nothing else", () => {
    const plain = contentSecurityPolicy(HTML);
    const withAi = contentSecurityPolicy(HTML, ["http://localhost:11434", "https://api.example.com"]);
    expect(withAi).toContain("connect-src 'self' wss: http://localhost:11434 https://api.example.com;");
    expect(withAi.replace(" http://localhost:11434 https://api.example.com", "")).toBe(plain);
  });
});

describe("serveStatic with AI origins", () => {
  const dirs: string[] = [];
  const closers: (() => void)[] = [];
  afterAll(() => {
    for (const close of closers) close();
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  async function csp(origins?: string[]): Promise<string | null> {
    const dir = mkdtempSync(path.join(tmpdir(), "lanchat-ai-static-"));
    dirs.push(dir);
    mkdirSync(path.join(dir, "assets"));
    writeFileSync(path.join(dir, "index.html"), HTML);
    writeFileSync(path.join(dir, "assets", "app.js"), "1");
    const server = createServer(serveStatic(dir, origins ? { aiOrigins: origins } : undefined));
    closers.push(() => server.close());
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    const res = await fetch(`http://127.0.0.1:${address.port}/room/ABC123`);
    return res.headers.get("content-security-policy");
  }

  it("serves the unchanged policy by default and the extended one when configured", async () => {
    expect(await csp()).toBe(contentSecurityPolicy(HTML));
    expect(await csp([])).toBe(contentSecurityPolicy(HTML));
    expect(await csp(["http://localhost:11434"])).toContain("connect-src 'self' wss: http://localhost:11434;");
  });
});

function get(url: string): Promise<{ body: string; csp: string | undefined }> {
  return new Promise((resolve, reject) => {
    request(url, { rejectUnauthorized: false }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => resolve({ body, csp: res.headers["content-security-policy"] as string | undefined }));
    })
      .on("error", reject)
      .end();
  });
}

describe("serve.ts startup", () => {
  let scratch = "";
  const root = path.resolve(import.meta.dirname, "..", "..");

  beforeAll(() => {
    scratch = mkdtempSync(path.join(tmpdir(), "lanchat-ai-serve-"));
    mkdirSync(path.join(scratch, "app", "dist"), { recursive: true });
    writeFileSync(path.join(scratch, "app", "dist", "index.html"), HTML);
    mkdirSync(path.join(scratch, "certs"));
    execSync(
      `openssl req -x509 -newkey rsa:2048 -keyout ${scratch}/certs/key.pem -out ${scratch}/certs/cert.pem -days 1 -nodes -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost"`,
      { stdio: "ignore" },
    );
  });
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  function run(env: Record<string, string>): Promise<{ code: number | null; out: string; err: string; stop: () => void }> {
    return new Promise((resolve) => {
      const child = spawn(path.join(root, "node_modules", ".bin", "tsx"), [path.join(root, "server", "serve.ts")], {
        env: { ...process.env, LANCHAT_ROOT: scratch, PORT: "0", NODE_TLS_REJECT_UNAUTHORIZED: "0", ...env },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      let err = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      const finish = () => resolve({ code: child.exitCode, out, err, stop: () => child.kill() });
      child.on("exit", finish);
      const timer = setInterval(() => {
        if (/AI assist/.test(out)) {
          clearInterval(timer);
          finish();
        }
      }, 50);
      setTimeout(() => {
        clearInterval(timer);
        finish();
      }, 8000);
    });
  }

  it("refuses to start on a bad AI_ORIGINS and says which entry", async () => {
    const result = await run({ AI_ORIGINS: "https://ok.example.com,http://192.168.1.5:11434" });
    expect(result.code).toBe(1);
    expect(result.err).toContain("AI_ORIGINS");
    expect(result.err).toContain("http://192.168.1.5:11434");
    expect(result.out).not.toContain("app + signaling");
  });

  it("starts with AI off by default: empty list in /health and the unchanged policy", async () => {
    const result = await run({});
    try {
      expect(result.out).toContain("AI assist off");
      const port = /on https:\/\/localhost:(\d+)/.exec(result.out)?.[1];
      expect(port).toBeDefined();
      const health = JSON.parse((await get(`https://localhost:${port}/health`)).body);
      expect(health.aiOrigins).toEqual([]);
      expect((await get(`https://localhost:${port}/`)).csp).toBe(contentSecurityPolicy(HTML));
    } finally {
      result.stop();
    }
  });

  it("starts with a list: reported in /health and appended to the served policy", async () => {
    const result = await run({ AI_ORIGINS: "http://localhost:11434, https://api.example.com" });
    try {
      expect(result.out).toContain("AI assist allowed for http://localhost:11434, https://api.example.com");
      const port = /on https:\/\/localhost:(\d+)/.exec(result.out)?.[1];
      expect(port).toBeDefined();
      const health = JSON.parse((await get(`https://localhost:${port}/health`)).body);
      expect(health.aiOrigins).toEqual(["http://localhost:11434", "https://api.example.com"]);
      expect((await get(`https://localhost:${port}/room/ABC123`)).csp).toBe(
        contentSecurityPolicy(HTML, ["http://localhost:11434", "https://api.example.com"]),
      );
    } finally {
      result.stop();
    }
  });
});
