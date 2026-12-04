import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { serveStatic } from "../src/index.ts";

const dirs: string[] = [];
const servers: { close: () => void }[] = [];

afterEach(() => {
  while (servers.length) servers.pop()?.close();
  while (dirs.length) {
    const dir = dirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

async function serve(): Promise<string> {
  const dir = mkdtempSync(path.join(tmpdir(), "lanchat-static-"));
  dirs.push(dir);
  mkdirSync(path.join(dir, "assets"));
  writeFileSync(path.join(dir, "index.html"), "<!doctype html><title>LAN Chat</title>");
  writeFileSync(path.join(dir, "assets", "app.js"), "console.log('ok')");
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
    expect(await index.text()).toContain("LAN Chat");

    const asset = await fetch(`${base}/assets/app.js`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get("content-type")).toContain("javascript");
    expect(asset.headers.get("cache-control")).toContain("max-age");

    const fallback = await fetch(`${base}/room/ABC123`);
    expect(fallback.status).toBe(200);
    expect(await fallback.text()).toContain("LAN Chat");

    const missing = await fetch(`${base}/assets/missing.js`);
    expect(missing.status).toBe(404);

    const traversal = await fetch(`${base}/../package.json`);
    expect([400, 404]).toContain(traversal.status);
  });
});