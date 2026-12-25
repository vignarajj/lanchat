// Verify a running packaged bundle. Usage:
//   LANCHAT_URL=https://localhost:8444 node scripts/verify-bundle.mjs
// Self-signed pilot certs are expected, so TLS verification is disabled for
// this local check only.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

const { readFileSync } = await import("node:fs");
const protocol = Number(/PROTOCOL_VERSION\s*=\s*(\d+)/.exec(readFileSync(new URL("../server/src/protocol.ts", import.meta.url), "utf8"))?.[1]);

const base = (process.env.LANCHAT_URL ?? "https://localhost:8444").replace(/\/$/, "");
const checks = [];

async function check(name, fn) {
  try {
    await fn();
    checks.push({ name, result: "PASS" });
  } catch (error) {
    checks.push({ name, result: "FAIL", error: error instanceof Error ? error.message : String(error) });
  }
}

await check("health", async () => {
  const res = await fetch(`${base}/health`);
  if (!res.ok) throw new Error(`status ${res.status}`);
  const body = await res.json();
  if (!body.ok || !body.version || body.protocol !== protocol) throw new Error(JSON.stringify(body));
});

let assetPath = "";
await check("index", async () => {
  const res = await fetch(`${base}/`);
  if (!res.ok) throw new Error(`status ${res.status}`);
  const html = await res.text();
  const match = html.match(/src="(\/assets\/[^"]+\.js)"/);
  if (!match) throw new Error("no bundled script");
  assetPath = match[1];
});

await check("security-headers", async () => {
  const res = await fetch(`${base}/`);
  const csp = res.headers.get("content-security-policy") ?? "";
  const scriptSrc = csp.split(";").find((d) => d.trim().startsWith("script-src")) ?? "";
  if (!scriptSrc.includes("'sha256-")) throw new Error(`no inline-script hash in CSP: ${csp || "(missing)"}`);
  if (scriptSrc.includes("unsafe-inline")) throw new Error("script-src allows 'unsafe-inline'");
  if (!csp.includes("frame-ancestors 'none'")) throw new Error("CSP missing frame-ancestors");
  if (res.headers.get("referrer-policy") !== "no-referrer") throw new Error("missing Referrer-Policy");
  if (res.headers.get("x-frame-options") !== "DENY") throw new Error("missing X-Frame-Options");
});

await check("asset", async () => {
  const res = await fetch(`${base}${assetPath}`);
  if (!res.ok) throw new Error(`status ${res.status}`);
  if (!res.headers.get("content-type")?.includes("javascript")) throw new Error("bad MIME");
  if (res.headers.get("x-content-type-options") !== "nosniff") throw new Error("missing nosniff");
});

await check("spa-fallback", async () => {
  const res = await fetch(`${base}/room/ABC123`);
  if (!res.ok) throw new Error(`status ${res.status}`);
  if (!(await res.text()).includes("<div id=\"app\">")) throw new Error("not the app shell");
});

await check("admin", async () => {
  const res = await fetch(`${base}/config`);
  const body = await res.json();
  if (!res.ok || body.admin !== true) throw new Error(JSON.stringify(body));
  const room = await fetch(`${base}/admin/rooms`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  if (room.status !== 401) throw new Error(`making a room without signing in gave ${room.status}`);
});

await check("certificate", async () => {
  const res = await fetch(`${base}/lanchat.crt`);
  if (!res.ok) throw new Error(`status ${res.status}`);
  const body = await res.text();
  if (!body.startsWith("-----BEGIN CERTIFICATE-----")) throw new Error("not a PEM certificate");
  if (body.includes("PRIVATE KEY")) throw new Error("key material served");
});

await check("pdf-assets", async () => {
  // The PDF viewer's decoders and fonts are served locally (app/dist/pdfjs).
  const wasm = await fetch(`${base}/pdfjs/wasm/openjpeg.wasm`);
  if (!wasm.ok) throw new Error(`openjpeg.wasm status ${wasm.status}`);
  if (wasm.headers.get("content-type") !== "application/wasm") throw new Error(`wasm MIME ${wasm.headers.get("content-type")}`);
  const font = await fetch(`${base}/pdfjs/standard_fonts/FoxitSymbol.pfb`);
  if (!font.ok) throw new Error(`FoxitSymbol.pfb status ${font.status}`);
  const cmap = await fetch(`${base}/pdfjs/cmaps/UniJIS-UTF16-H.bcmap`);
  if (!cmap.ok) throw new Error(`CMap status ${cmap.status}`);
});

await check("traversal", async () => {
  const res = await fetch(`${base}/../package.json`);
  if (![400, 404].includes(res.status)) throw new Error(`status ${res.status}`);
});

for (const check of checks) console.log(`${check.result} ${check.name}${check.error ? ` — ${check.error}` : ""}`);
if (checks.some((c) => c.result === "FAIL")) process.exit(1);
console.log(`[verify] ${checks.length} checks passed against ${base}`);