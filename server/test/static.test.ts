import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { contentSecurityPolicy, inlineScriptHashes, serveStatic } from "../src/index.ts";

const THEME_SCRIPT = `
      try { document.documentElement.setAttribute("data-theme", "dark"); } catch (e) {}
    `;
const INDEX_HTML =
  `<!doctype html><title>LAN Chat</title><script>${THEME_SCRIPT}</script>` +
  `<script type="module" crossorigin src="/assets/app.js"></script><div id="app"></div>`;

const sha256 = (text: string) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

const dirs: string[] = [];
const servers: { close: () => void }[] = [];

afterEach(() => {
  while (servers.length) servers.pop()?.close();
  while (dirs.length) {
    const dir = dirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

const BIG_SCRIPT = "console.log('lan chat');\n".repeat(400);

async function serve(dir = mkdtempSync(path.join(tmpdir(), "lanchat-static-"))): Promise<string> {
  dirs.push(dir);
  mkdirSync(path.join(dir, "assets"));
  writeFileSync(path.join(dir, "index.html"), INDEX_HTML);
  writeFileSync(path.join(dir, "assets", "app.js"), "console.log('ok')");
  writeFileSync(path.join(dir, "assets", "big.js"), BIG_SCRIPT);
  mkdirSync(path.join(dir, "pdfjs", "wasm"), { recursive: true });
  writeFileSync(path.join(dir, "pdfjs", "wasm", "openjpeg.wasm"), Buffer.from([0, 0x61, 0x73, 0x6d]));
  const server = createServer(serveStatic(dir));
  servers.push({ close: () => server.close() });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return `http://127.0.0.1:${address.port}`;
}

describe("static bundle", () => {
  it("serves index, assets and SPA fallback with safe headers", async () => {
    const base = await serve();
    const index = await fetch(`${base}/`);
    expect(index.status).toBe(200);
    expect(index.headers.get("content-type")).toContain("text/html");
    expect(index.headers.get("x-content-type-options")).toBe("nosniff");
    expect(index.headers.get("cross-origin-opener-policy")).toBe("same-origin");
    expect(index.headers.get("permissions-policy")).toContain("camera=()");
    expect(await index.text()).toContain("LAN Chat");

    const asset = await fetch(`${base}/assets/app.js`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get("content-type")).toContain("javascript");
    expect(asset.headers.get("cache-control")).toContain("max-age");

    // pdf.js image decoders need the WebAssembly type.
    const wasm = await fetch(`${base}/pdfjs/wasm/openjpeg.wasm`);
    expect(wasm.status).toBe(200);
    expect(wasm.headers.get("content-type")).toBe("application/wasm");

    const fallback = await fetch(`${base}/room/ABC123`);
    expect(fallback.status).toBe(200);
    expect(await fallback.text()).toContain("LAN Chat");

    const missing = await fetch(`${base}/assets/missing.js`);
    expect(missing.status).toBe(404);

    const traversal = await fetch(`${base}/../package.json`);
    expect([400, 404]).toContain(traversal.status);
  });

  it("sends CSP, referrer and framing headers; CSP allows the inline script by hash", async () => {
    const base = await serve();
    const index = await fetch(`${base}/`);
    expect(index.headers.get("referrer-policy")).toBe("no-referrer");
    expect(index.headers.get("x-frame-options")).toBe("DENY");
    const csp = index.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain(`script-src 'self' ${sha256(THEME_SCRIPT)}`);
    expect(csp).toContain("connect-src 'self' wss:");
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    const scriptSrc = csp.split(";").find((d) => d.trim().startsWith("script-src")) ?? "";
    expect(scriptSrc).not.toContain("unsafe-inline");
    expect(scriptSrc).not.toContain("unsafe-eval");

    // SPA fallback serves the same document, so it carries the same policy.
    // pdf.js image decoders need the WebAssembly type.
    const wasm = await fetch(`${base}/pdfjs/wasm/openjpeg.wasm`);
    expect(wasm.status).toBe(200);
    expect(wasm.headers.get("content-type")).toBe("application/wasm");

    const fallback = await fetch(`${base}/room/ABC123`);
    expect(fallback.headers.get("content-security-policy")).toBe(csp);

    // Non-HTML and error responses still get the framing/referrer headers.
    const asset = await fetch(`${base}/assets/app.js`);
    expect(asset.headers.get("x-frame-options")).toBe("DENY");
    expect(asset.headers.get("content-security-policy")).toBeNull();
    const missing = await fetch(`${base}/assets/missing.js`);
    expect(missing.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("compresses large text files for clients that accept it", async () => {
    const base = await serve();
    const get = (file: string, accept: string) => fetch(`${base}/assets/${file}`, { headers: { "accept-encoding": accept } });

    for (const [accept, encoding] of [["gzip, deflate, br", "br"], ["gzip", "gzip"], ["br;q=0, gzip;q=0.5", "gzip"]] as const) {
      const res = await get("big.js", accept);
      expect(res.headers.get("content-encoding")).toBe(encoding);
      expect(res.headers.get("vary")).toBe("accept-encoding");
      expect(Number(res.headers.get("content-length"))).toBeLessThan(BIG_SCRIPT.length / 4);
      expect(await res.text()).toBe(BIG_SCRIPT);
    }

    const plain = await get("big.js", "identity");
    expect(plain.headers.get("content-encoding")).toBeNull();
    expect(plain.headers.get("vary")).toBe("accept-encoding");
    expect(await plain.text()).toBe(BIG_SCRIPT);

    // Too small to be worth it.
    const small = await get("app.js", "br");
    expect(small.headers.get("content-encoding")).toBeNull();
  });

  it("serves a rewritten file afresh and lets hashed assets be cached for good", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "lanchat-static-"));
    const base = await serve(dir);
    const get = () => fetch(`${base}/assets/big.js`, { headers: { "accept-encoding": "br" } });

    const first = await get();
    expect(first.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(await first.text()).toBe(BIG_SCRIPT);

    writeFileSync(path.join(dir, "assets", "big.js"), `${BIG_SCRIPT}// changed\n`);
    expect(await (await get()).text()).toBe(`${BIG_SCRIPT}// changed\n`);

    expect((await fetch(`${base}/`)).headers.get("cache-control")).toBe("no-cache");
    expect((await fetch(`${base}/pdfjs/wasm/openjpeg.wasm`)).headers.get("cache-control")).toBe("public, max-age=3600");
  });

  it("hashes inline scripts only, normalizing CRLF like the HTML parser", () => {
    expect(inlineScriptHashes('<script src="/a.js"></script><script type="module" src=/b.js></script>')).toEqual([]);
    expect(inlineScriptHashes("<script></script>")).toEqual([]);
    expect(inlineScriptHashes("<SCRIPT>a()\r\nb()</SCRIPT>")).toEqual([sha256("a()\nb()")]);
    expect(contentSecurityPolicy("<p>no scripts</p>")).toContain("script-src 'self';");
  });

  it("app/index.html has exactly the one pre-paint theme script, covered by the policy", () => {
    // The production bundle is built from this file; if someone adds another
    // inline script (or an inline handler) this test forces a policy review.
    const source = readFileSync(path.join(import.meta.dirname, "..", "..", "app", "index.html"), "utf8");
    const hashes = inlineScriptHashes(source);
    expect(hashes).toHaveLength(1);
    expect(source).toContain("lanchat.theme.v1");
    expect(source).not.toMatch(/\son[a-z]+\s*=/i);
    expect(contentSecurityPolicy(source)).toContain(`script-src 'self' ${hashes[0]}`);
  });
});
