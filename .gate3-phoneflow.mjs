// Gate 3 supplement: post-sleep, does the PHONE webview still process traffic?
// Phone side btnText → Mac acks. Reuses .gate2-runtime.json targets.
import { readFileSync } from "node:fs";
import WebSocket from "ws";

const rt = JSON.parse(readFileSync(".gate2-runtime.json", "utf8"));
function cdp(ws) { let id = 0; const pending = new Map(); ws.on("message", (d) => { const m = JSON.parse(d); if (m.id && pending.has(m.id)) { const r = pending.get(m.id); pending.delete(m.id); m.error ? r.reject(new Error(m.error.message)) : r.resolve(m.result); } }); return { send(method, params = {}) { return new Promise((resolve, reject) => { const mid = ++id; pending.set(mid, { resolve, reject }); ws.send(JSON.stringify({ id: mid, method, params })); }); } }; }
async function connectPage(targetId, port) {
  const list = await fetch(`http://localhost:${port}/json/list`).then(r => r.json());
  const t = list.find(t => t.id === targetId) || list.find(t => t.type === "page" && /LAN Chat/.test(t.title));
  if (!t) throw new Error("page target not found");
  const ws = new WebSocket(t.webSocketDebuggerUrl, { rejectUnauthorized: false });
  await new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); });
  const c = cdp(ws); await c.send("Runtime.enable");
  return { send: async (expr) => (await c.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result.value };
}
const ROWS = `(() => { const s = window.__spike; return [...(s.run?.rows?.values() || [])].map(r => ({ sent: r.sent, total: r.total, acked: r.acked, dupes: r.dupes })); })()`;
const until = async (fn, timeout, label) => { const end = Date.now() + timeout; let last; while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch {} await new Promise(r => setTimeout(r, 400)); } throw new Error(`timeout ${label}: ${JSON.stringify(last)}`); };

const mac = await connectPage(rt.mac?.opM0, 9333);
const phone = await connectPage(rt.phone, 9223);
await phone.send(`document.getElementById('btnText').click()`);
console.log("phone btnText fired; waiting for Mac acks…");
const rows = await until(async () => {
  const r = await phone.send(ROWS);
  return r.length > 0 && r.every(x => x.sent === x.total && x.acked === x.total) ? r : null;
}, 25000, "phone-sent acks");
console.log("PHONE-SENT FLOW POST-SLEEP:", JSON.stringify(rows));
console.log("VERDICT: phone webview processes DataChannel traffic after wake");
process.exit(0);
