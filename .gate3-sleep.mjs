// Gate 3: phone screen-off/background survival probe (runs AFTER wake).
// Assumes a live Mac↔phone DataChannel from GATE2_MODE=setup (.gate2-runtime.json).
import { readFileSync } from "node:fs";
import WebSocket from "ws";

const rt = JSON.parse(readFileSync(".gate2-runtime.json", "utf8"));
const t0 = Date.now();

function cdp(ws) {
  let id = 0; const pending = new Map();
  ws.on("message", (d) => { const m = JSON.parse(d); if (m.id && pending.has(m.id)) { const r = pending.get(m.id); pending.delete(m.id); m.error ? r.reject(new Error(m.error.message)) : r.resolve(m.result); } });
  return { send(method, params = {}) { return new Promise((resolve, reject) => { const mid = ++id; pending.set(mid, { resolve, reject }); ws.send(JSON.stringify({ id: mid, method, params })); }); } };
}
async function connectPage(targetId, port) {
  const list = await fetch(`http://localhost:${port}/json/list`).then(r => r.json());
  const t = list.find(t => t.id === targetId) || list.find(t => t.type === "page" && /LAN Chat/.test(t.title));
  if (!t) throw new Error(`page target not found (port ${port})`);
  const ws = new WebSocket(t.webSocketDebuggerUrl, { rejectUnauthorized: false });
  await new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); });
  const c = cdp(ws);
  await c.send("Runtime.enable");
  return { c, send: async (expr) => (await c.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result.value };
}
// Page-side dump — Maps must be spread INSIDE the page (CDP returnByValue destroys them).
const DUMP = `(() => { const s = window.__spike; if (!s) return null; return { selfId: s.selfId, room: s.room, nick: s.nick, peers: [...s.peers.values()].map(p => ({ nick: p.nick, dc: (typeof p.dc === 'string' ? p.dc : (p.dc && p.dc.readyState) || String(p.dc)), firstMs: p.firstMs, pairType: p.pairType })) }; })()`;
const dump = (s) => JSON.stringify(s);
const openCount = (s) => (s?.peers || []).filter(p => /open/i.test(String(p.dc))).length;
const until = async (fn, timeout, label) => { const end = Date.now() + timeout; let last; while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch {} await new Promise(r => setTimeout(r, 400)); } throw new Error(`timeout ${label}: ${JSON.stringify(last)}`); };

const mac = await connectPage(rt.mac?.opM0, 9333);
const phone = await connectPage(rt.phone, 9223);

const preMac = await mac.send(DUMP);
const prePhone = await phone.send(DUMP);
console.log(`pre  (${Date.now() - t0}ms) mac:`, dump(preMac));
console.log(`pre  (${Date.now() - t0}ms) phone:`, dump(prePhone));
console.log(`pre  open dcs: mac=${openCount(preMac)} phone=${openCount(prePhone)}`);

if (!openCount(preMac)) { console.log("VERDICT: DEAD — no open DataChannel on Mac after sleep window"); process.exit(0); }

await mac.send(`document.getElementById('btnText').click()`);
console.log(`post (${Date.now() - t0}ms) text fired (N=100 → all open peers)`);
try {
  await until(async () => {
    const s = await mac.send(`(() => { const s = window.__spike; const rows = [...(s.run?.rows?.values() || [])]; return rows.length > 0 ? rows.map(r => ({ sent: r.sent, total: r.total, acked: r.acked, dupes: r.dupes })) : []; })()`);
    return s.length > 0 && s.every(r => r.sent === r.total && r.acked === r.total);
  }, 25000, "post-sleep text acks");
  const rows = await mac.send(`(() => { const s = window.__spike; return [...(s.run?.rows?.values() || [])].map(r => ({ sent: r.sent, total: r.total, acked: r.acked, dupes: r.dupes })); })()`);
  console.log(`post (${Date.now() - t0}ms) TEXT FLOW AFTER SLEEP:`, JSON.stringify(rows));
  console.log("VERDICT: SURVIVED — DataChannel alive and passing traffic after 5-min screen-off");
} catch (e) {
  console.log(`post (${Date.now() - t0}ms) text flow FAILED after sleep:`, e.message);
  console.log("VERDICT: DEGRADED — mac post state:", dump(await mac.send(DUMP).catch(() => null)));
}
console.log(`post phone state:`, dump(await phone.send(DUMP).catch(() => null)));
process.exit(0);
