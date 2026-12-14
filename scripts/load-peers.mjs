// Joins N people to one room on a throwaway server and reports how the room copes:
// time until every person is linked to every other, signaling frames per person, frames the
// server refused, and memory per tab. One headless Chrome, one isolated browser context per
// person, so each has its own storage and its own identity. No new dependency.
//
//   node scripts/load-peers.mjs [count ...]      default: 5 30
//
// Needs `pnpm --filter @lanchat/app build` first. Set CHROME to a Chrome binary if it is not in
// the usual place. Set KEEP=1 to leave the numbers file in results/.
import { spawn } from "node:child_process";
import https from "node:https";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WebSocket = createRequire(path.join(ROOT, "server/package.json"))("ws");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const counts = process.argv.slice(2).map(Number).filter((n) => n > 1);
if (counts.length === 0) counts.push(5, 30);

const CHROME =
  process.env.CHROME ??
  ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(existsSync);
if (!CHROME) throw new Error("no Chrome found; set CHROME");
if (!existsSync(path.join(ROOT, "app/dist/index.html"))) throw new Error("build the app first");

// Runs in every page before the app: counts signaling traffic and watches peer links.
const SPY = `(() => {
  const lc = (window.__lc = { sent: 0, refused: 0, channels: [] });
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) { lc.sent += 1; return send.call(this, data); };
  const add = WebSocket.prototype.addEventListener;
  WebSocket.prototype.addEventListener = function (type, fn, opts) {
    if (type === "message") {
      const inner = fn;
      fn = function (ev) { try { if (typeof ev.data === "string" && ev.data.includes('"throttled"')) lc.refused += 1; } catch {} return inner.call(this, ev); };
    }
    return add.call(this, type, fn, opts);
  };
  const create = RTCPeerConnection.prototype.createDataChannel;
  RTCPeerConnection.prototype.createDataChannel = function (...a) { const ch = create.apply(this, a); lc.channels.push(ch); return ch; };
  const NativePC = window.RTCPeerConnection;
  window.RTCPeerConnection = function (...a) {
    const pc = new NativePC(...a);
    pc.addEventListener("datachannel", (e) => lc.channels.push(e.channel));
    return pc;
  };
  window.RTCPeerConnection.prototype = NativePC.prototype;
})();`;

// The test server is on this computer with a self-made certificate.
function post(port, route, body, token) {
  return new Promise((resolve, reject) => {
    const req = https.request({ host: "localhost", port, path: route, method: "POST", rejectUnauthorized: false,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d));
      res.on("end", () => (res.statusCode === 200 ? resolve(JSON.parse(text)) : reject(new Error(`${route}: ${res.statusCode} ${text}`))));
    });
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}

async function run(count) {
  const data = mkdtempSync(path.join(tmpdir(), "lanchat-load-"));
  const port = 8400 + Math.floor(Math.random() * 90);
  const server = spawn("node", ["--import", "tsx", "server/serve.ts"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), DATA_DIR: data, MAX_SOCKETS_PER_IP: "1000", LINK_PREVIEWS: "off" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  server.stdout.on("data", (d) => (out += d));
  server.stderr.on("data", (d) => (out += d));
  for (let i = 0; i < 100 && !out.includes("app + signaling"); i++) await sleep(100);
  if (!out.includes("app + signaling")) throw new Error(`server did not start: ${out}`);

  // Rooms are made by the admin: set a passcode, then add the room.
  const { token } = await post(port, "/admin/setup", { passcode: "246810" });
  await post(port, "/admin/rooms", { code: "LOAD01" }, token);

  // One Chrome holds only so many peer links before it runs out of sockets, so many people are
  // spread over several, each with its own profile.
  const PER_BROWSER = Number(process.env.PER_BROWSER) || 25;
  const browsers = [];
  for (let k = 0; k < Math.ceil(count / PER_BROWSER); k++) {
    const debugPort = 9300 + Math.floor(Math.random() * 600);
    const profile = mkdtempSync(path.join(tmpdir(), "lanchat-chrome-"));
    const chrome = spawn(CHROME, [
      "--headless=new", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`,
      "--ignore-certificate-errors", "--no-first-run", "about:blank",
    ], { stdio: "ignore" });
    let ws;
    for (let i = 0; i < 60 && !ws; i++) {
      try {
        const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json();
        ws = new WebSocket(webSocketDebuggerUrl, { maxPayload: 100 * 1024 * 1024 });
        await new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); });
      } catch { ws = undefined; await sleep(200); }
    }
    if (!ws) throw new Error("no browser");
    let seq = 0;
    const pending = new Map();
    ws.on("message", (raw) => {
      const m = JSON.parse(raw);
      const p = m.id && pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      m.error ? p.reject(new Error(`${p.method}: ${m.error.message}`)) : p.resolve(m.result);
    });
    const send = (method, params = {}, sessionId) =>
      new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject, method });
        ws.send(JSON.stringify({ id, method, params, sessionId }));
      });
    browsers.push({ ws, send, chrome, profile });
  }

  const pages = [];
  const started = Date.now();
  try {
    for (let i = 0; i < count; i++) {
      const { send } = browsers[Math.floor(i / PER_BROWSER)];
      const { browserContextId } = await send("Target.createBrowserContext");
      const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
      const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
      const call = (m, p) => send(m, p, sessionId);
      await call("Runtime.enable");
      await call("Page.enable");
      await call("Page.addScriptToEvaluateOnNewDocument", { source: SPY });
      const ev = async (expression) => (await call("Runtime.evaluate", { expression, returnByValue: true })).result.value;
      await call("Page.navigate", { url: `https://localhost:${port}/?room=LOAD01` });
      for (let t = 0; t < 100 && !(await ev(`!!document.getElementById("nick")`)); t++) await sleep(100);
      await ev(`(() => { const e = document.getElementById("nick"); e.value = "P${i + 1}"; e.dispatchEvent(new Event("input", { bubbles: true })); e.closest("form").requestSubmit(); })()`);
      pages.push({ ev, call, joinedAt: Date.now() });
      await sleep(150);
    }
    const lastJoin = Date.now();
    const want = count - 1;
    const linked = () => Promise.all(pages.map((p) => p.ev(`window.__lc.channels.filter((c) => c.readyState === "open").length`)));
    let counts_ = [];
    let settled = null;
    for (let t = 0; t < Number(process.env.WAIT_TICKS || 240); t++) {
      counts_ = await linked();
      if (counts_.every((n) => n >= want)) { settled = Date.now(); break; }
      if (t % 20 === 0) console.log(`  ${Math.round((Date.now() - lastJoin) / 1000)}s: fewest links ${Math.min(...counts_)}, most ${Math.max(...counts_)} of ${want}`);
      await sleep(500);
    }
    if (!settled) console.log("first screen:", JSON.stringify((await pages[0].ev(`document.body.innerText`)).slice(0, 300)));
    const inRoom = (await Promise.all(pages.map((p) => p.ev(`/Find people/.test(document.body.innerText)`)))).filter(Boolean).length;
    const spread = {};
    for (const n of counts_) spread[n] = (spread[n] ?? 0) + 1;
    console.log(`in the room: ${inRoom} of ${count}; links open per person (links: people):`, JSON.stringify(spread));
    const stats = await Promise.all(pages.map((p) => p.ev(`({ sent: window.__lc.sent, refused: window.__lc.refused, heap: performance.memory ? performance.memory.usedJSHeapSize : 0 })`)));
    const sum = (k) => stats.reduce((a, s) => a + s[k], 0);
    const result = {
      people: count,
      linkedEveryone: settled !== null,
      secondsAfterLastJoin: settled ? +((settled - lastJoin) / 1000).toFixed(1) : null,
      worstLinked: Math.min(...counts_),
      framesPerPerson: Math.round(sum("sent") / count),
      mostFramesOnePerson: Math.max(...stats.map((s) => s.sent)),
      framesRefused: sum("refused"),
      heapMiBPerTab: +(sum("heap") / count / 1048576).toFixed(1),
      totalSeconds: +((Date.now() - started) / 1000).toFixed(1),
    };
    return result;
  } finally {
    for (const b of browsers) {
      b.ws.close();
      b.chrome.kill("SIGKILL");
    }
    server.kill("SIGTERM");
    await sleep(1500);
    // Chrome may still be writing for a moment; a leftover temp folder is harmless.
    for (const dir of [data, ...browsers.map((b) => b.profile)]) {
      try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch {}
    }
  }
}

const results = [];
for (const n of counts) {
  console.log(`\n== ${n} people ==`);
  const r = await run(n);
  results.push(r);
  console.table([r]);
}
if (process.env.KEEP) {
  mkdirSync(path.join(ROOT, "results"), { recursive: true });
  writeFileSync(path.join(ROOT, "results/load-peers.json"), JSON.stringify(results, null, 2) + "\n");
}
process.exit(results.every((r) => r.linkedEveryone && r.framesRefused === 0) ? 0 : 1);
