// Verify a running packaged bundle. Usage:
//   LANCHAT_URL=https://localhost:8444 node scripts/verify-bundle.mjs
// Self-signed pilot certs are expected, so TLS verification is disabled for
// this local check only.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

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
  if (!body.ok || !body.version || body.protocol !== 1) throw new Error(JSON.stringify(body));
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

await check("traversal", async () => {
  const res = await fetch(`${base}/../package.json`);
  if (![400, 404].includes(res.status)) throw new Error(`status ${res.status}`);
});

for (const check of checks) console.log(`${check.result} ${check.name}${check.error ? ` — ${check.error}` : ""}`);
if (checks.some((c) => c.result === "FAIL")) process.exit(1);
console.log(`[verify] ${checks.length} checks passed against ${base}`);