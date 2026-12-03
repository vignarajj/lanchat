// One-shot Jelly WebView probe: navigate + report page state.
// Usage: node .drive-phone.mjs <url>
import { readFileSync } from "node:fs";
import WebSocket from "ws";

const url = process.argv[2] ?? "https://172.16.16.196:8443";
const list = JSON.parse(await (await fetch("http://localhost:9223/json/list")).text());
const page = list.find((t) => t.type === "page");
if (!page) { console.error("NO_PAGE"); process.exit(1); }

const ws = new WebSocket(page.webSocketDebuggerUrl, { rejectUnauthorized: false });
let id = 0; const pending = new Map(); const events = [];

function call(method, params = {}) {
  return new Promise((res, rej) => {
    const mid = ++id;
    pending.set(mid, { res, rej });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
}

ws.on("message", (d) => {
  const m = JSON.parse(d);
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? rej(new Error(m.error.message)) : res(m.result);
  } else if (m.method) {
    events.push({ m: m.method, p: m.params?.url || m.params?.frame?.url });
  }
});

await new Promise((r) => ws.once("open", r));
await call("Page.enable");
await call("Runtime.enable");
await call("Page.navigate", { url }).catch((e) => console.log("NAV_ERR", e.message));
await new Promise((r) => setTimeout(r, 5000));

const state = await call("Runtime.evaluate", {
  expression: `JSON.stringify({
    href: location.href,
    title: document.title,
    text: (document.body?.innerText || "").slice(0, 300)
  })`,
  returnByValue: true,
});
console.log("STATE:", state.result.value);
console.log("EVENTS(recent):", JSON.stringify(events.slice(-8)));
ws.close();
process.exit(0);
