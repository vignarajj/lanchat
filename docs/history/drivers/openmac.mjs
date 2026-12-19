// One-shot: open spike page in the :9333 instance, close the chrome://intro tab.
import { createRequire } from "node:module";
const WebSocket = createRequire(new URL("./server/package.json", import.meta.url))("ws");
const url = process.argv[2] ?? "https://172.16.16.196:8443";
const port = 9333;

const create = async () => {
  const r = await fetch(`http://127.0.0.1:${port}/json/new`, { method: "PUT" });
  return r.json();
};
const closeTab = async (id) => (await fetch(`http://127.0.0.1:${port}/json/close/${id}`)).text();
const list = async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((t) => t.type === "page");

const t = await create();
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); });
let id = 0; const pending = new Map();
ws.on("message", (raw) => { const m = JSON.parse(raw); if (m.id && pending.has(m.id)) pending.get(m.id)(m); });
const send = (method, params) => new Promise((res, rej) => { const mid = ++id; pending.set(mid, (m) => (m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result))); ws.send(JSON.stringify({ id: mid, method, params })); });
await send("Page.enable");
await send("Page.navigate", { url });
const t0 = Date.now();
for (;;) {
  await new Promise((r) => setTimeout(r, 500));
  const r = await send("Runtime.evaluate", { expression: "document.readyState + '|' + document.title", returnByValue: true });
  if (String(r.result.value).includes("LAN Chat") || Date.now() - t0 > 15000) { console.log("page:", r.result.value); break; }
}
ws.close();
for (const p of await list()) if (p.url.startsWith("chrome://")) console.log("closed intro:", await closeTab(p.id));
const rest = await list();
console.log("final:", rest.map((x) => `${x.title} :: ${x.url.slice(0, 50)}`).join(" | "));
