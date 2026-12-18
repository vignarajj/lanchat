// Joins N people to one room on a throwaway server and reports how the room copes: time until
// every person is linked to every other, how long one group message takes to reach everyone,
// signaling frames per person, frames the server refused, and what it cost the computer (memory,
// CPU). Headless Chrome, one isolated browser context per person, so each has its own storage and
// identity; several Chrome processes when there are many. No new dependency.
//
//   node scripts/load-peers.mjs [count ...]      default: 5 30
//
// Every person here runs on this one computer, so the computer holds N x (N-1) link ends where a
// real room spreads them over N devices. The resource numbers say which limit was hit: if free
// memory or idle CPU ran out, the result says nothing about the app.
//
// ONE_DEVICE=1 asks the other question: what does ONE device in a full room carry? The first
// person runs alone in a Chrome of their own and is linked to all the others; the others each see
// only that person, so they hold one link each. That takes N-1 links off one device without the
// computer having to hold the whole mesh. Its memory and CPU are reported on their own.
//
//   PER_BROWSER=10   people per Chrome process (default 25)
//   WAIT_SECONDS=120 how long to wait for every link
//   MIN_FREE=8       stop when the computer has less than this percentage of memory free
//   MAX_LOAD=60      stop when the one-minute load average passes this (default 4 x cores)
//   RUN_SECONDS=420  give up on one size after this long, and report how far it got
//   KEEP=name        write the numbers to results/<name>.json
//
// Needs `pnpm --filter @lanchat/app build` first. Set CHROME to a Chrome binary if it is not in
// the usual place.
import { execFileSync, spawn } from "node:child_process";
import https from "node:https";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { cpus, loadavg, tmpdir, totalmem } from "node:os";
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
  const lc = (window.__lc = { sent: 0, refused: 0, channels: [], pcs: [], gotGroupMessage: 0, errors: [] });
  const watch = (ch) => {
    lc.channels.push(ch);
    ch.addEventListener("message", (e) => {
      if (!lc.gotGroupMessage && typeof e.data === "string" && e.data.includes('"kind":"group-msg"')) lc.gotGroupMessage = Date.now();
    });
  };
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) { lc.sent += 1; return send.call(this, data); };
  const add = WebSocket.prototype.addEventListener;
  WebSocket.prototype.addEventListener = function (type, fn, opts) {
    if (type === "message") {
      const inner = fn;
      fn = function (ev) {
        try {
          if (typeof ev.data === "string" && ev.data.includes('"throttled"')) lc.refused += 1;
          // ONE_DEVICE: a bystander is told only about the first person.
          if (window.__onlyPeer) {
            const msg = JSON.parse(ev.data);
            // Its own entry stays in the list: the app needs it to know who it is.
            if (msg.type === "joined") lc.self = msg.id;
            if (msg.type === "peer-joined" && msg.nick !== window.__onlyPeer) return;
            if (Array.isArray(msg.peers)) ev = { data: JSON.stringify({ ...msg, peers: msg.peers.filter((p) => p.nick === window.__onlyPeer || p.id === lc.self) }) };
          }
        } catch {}
        return inner.call(this, ev);
      };
    }
    return add.call(this, type, fn, opts);
  };
  const create = RTCPeerConnection.prototype.createDataChannel;
  RTCPeerConnection.prototype.createDataChannel = function (...a) { const ch = create.apply(this, a); watch(ch); return ch; };
  const NativePC = window.RTCPeerConnection;
  window.RTCPeerConnection = function (...a) {
    let pc;
    try { pc = new NativePC(...a); } catch (error) { lc.errors.push(String(error).slice(0, 160)); throw error; }
    lc.pcs.push(pc);
    pc.addEventListener("datachannel", (e) => watch(e.channel));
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

/** Percentage of memory the computer could still hand out. */
function freePercent() {
  if (process.platform === "darwin") {
    return Number(/free percentage:\s*(\d+)/.exec(execFileSync("memory_pressure", ["-Q"], { encoding: "utf8" }))?.[1] ?? 100);
  }
  const info = readFileSync("/proc/meminfo", "utf8");
  const kb = (key) => Number(new RegExp(`${key}:\\s+(\\d+)`).exec(info)?.[1] ?? 0);
  return Math.round((100 * kb("MemAvailable")) / kb("MemTotal"));
}

/** Resident memory (GiB) and CPU (cores) of these processes and everything they started. */
function usage(rootPids) {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,rss=,%cpu="], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 })
    .trim().split("\n").map((line) => line.trim().split(/\s+/).map(Number));
  const children = new Map();
  for (const [pid, ppid] of rows) children.set(ppid, [...(children.get(ppid) ?? []), pid]);
  const mine = new Set();
  const stack = [...rootPids];
  while (stack.length) {
    const pid = stack.pop();
    if (mine.has(pid)) continue;
    mine.add(pid);
    stack.push(...(children.get(pid) ?? []));
  }
  let kb = 0;
  let cpu = 0;
  for (const [pid, , rss, percent] of rows) if (mine.has(pid)) { kb += rss; cpu += percent; }
  return { gib: +(kb / 1048576).toFixed(2), cores: +(cpu / 100).toFixed(1) };
}

const MIN_FREE = Number(process.env.MIN_FREE) || 8;
const WAIT_SECONDS = Number(process.env.WAIT_SECONDS) || 120;
const MAX_LOAD = Number(process.env.MAX_LOAD) || 4 * cpus().length;
const ONE_DEVICE = !!process.env.ONE_DEVICE;
const RUN_SECONDS = Number(process.env.RUN_SECONDS) || 420;

// The server and browsers of a run that is cut short must not stay behind.
const running = new Set();
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    for (const child of running) child.kill("SIGKILL");
    process.exit(1);
  });
}

async function run(count) {
  const data = mkdtempSync(path.join(tmpdir(), "lanchat-load-"));
  const port = 8400 + Math.floor(Math.random() * 90);
  const server = spawn("node", ["--import", "tsx", "server/serve.ts"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), DATA_DIR: data, MAX_SOCKETS_PER_IP: "1000", LINK_PREVIEWS: "off", ONE_USER_PER_IP: "off" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  running.add(server);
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
  // In ONE_DEVICE mode the first Chrome is the device being measured and holds only the first person.
  const browserCount = ONE_DEVICE ? 1 + Math.ceil((count - 1) / PER_BROWSER) : Math.ceil(count / PER_BROWSER);
  const browserOf = (i) => (ONE_DEVICE ? (i === 0 ? 0 : 1 + Math.floor((i - 1) / PER_BROWSER)) : Math.floor(i / PER_BROWSER));
  for (let k = 0; k < browserCount; k++) {
    const debugPort = 9300 + Math.floor(Math.random() * 600);
    const profile = mkdtempSync(path.join(tmpdir(), "lanchat-chrome-"));
    const chrome = spawn(CHROME, [
      "--headless=new", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`,
      "--ignore-certificate-errors", "--no-first-run",
      // A person's app is in front on their own device; do not let Chrome slow the hidden pages.
      "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
      "about:blank",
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
        // A page that stops answering must end the run, not hang it.
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method}: no answer in 45 s`)); }, 45_000);
        pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); }, method });
        ws.send(JSON.stringify({ id, method, params, sessionId }));
      });
    running.add(chrome);
    browsers.push({ ws, send, chrome, profile });
  }

  const pages = [];
  const started = Date.now();
  const peak = { gib: 0, cores: 0, minFree: 100, load: 0 };
  let stoppedBy = null;
  const sample = () => {
    const u = usage(browsers.map((b) => b.chrome.pid));
    const free = freePercent();
    peak.gib = Math.max(peak.gib, u.gib);
    peak.cores = Math.max(peak.cores, u.cores);
    peak.load = Math.max(peak.load, +loadavg()[0].toFixed(1));
    peak.minFree = Math.min(peak.minFree, free);
    if (free < MIN_FREE) stoppedBy = `memory: only ${free}% free`;
    if (Date.now() - started > RUN_SECONDS * 1000) stoppedBy = `time: still not done after ${RUN_SECONDS} s`;
    if (loadavg()[0] > MAX_LOAD) stoppedBy = `cpu: load average ${Math.round(loadavg()[0])} on ${cpus().length} cores`;
    return { ...u, free };
  };
  try {
    for (let i = 0; i < count && !stoppedBy; i++) {
      const { send } = browsers[browserOf(i)];
      const { browserContextId } = await send("Target.createBrowserContext");
      const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
      const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
      const call = (m, p) => send(m, p, sessionId);
      await call("Runtime.enable");
      await call("Page.enable");
      await call("Page.addScriptToEvaluateOnNewDocument", { source: (ONE_DEVICE && i > 0 ? `window.__onlyPeer = "P1";` : "") + SPY });
      const ev = async (expression) => (await call("Runtime.evaluate", { expression, returnByValue: true })).result.value;
      await call("Page.navigate", { url: `https://localhost:${port}/?room=LOAD01` });
      for (const until = Date.now() + 30_000; Date.now() < until && !(await ev(`!!document.getElementById("nick")`)); ) await sleep(100);
      await ev(`(() => { const e = document.getElementById("nick"); e.value = "P${i + 1}"; e.dispatchEvent(new Event("input", { bubbles: true })); e.closest("form").requestSubmit(); })()`);
      pages.push({ ev, call, joinedAt: Date.now() });
      const u = sample();
      if (i % 10 === 9) console.log(`  ${i + 1} joined: ${u.gib} GiB, ${u.cores} cores, ${u.free}% free, load ${Math.round(loadavg()[0])}`);
      await sleep(150);
    }
    const lastJoin = Date.now();
    const want = pages.length - 1;
    const wanted = (index) => (ONE_DEVICE && index > 0 ? 1 : want);
    const wantedTotal = pages.reduce((a, _p, index) => a + wanted(index), 0);
    const linked = () => Promise.all(pages.map((p) => p.ev(`window.__lc.channels.filter((c) => c.readyState === "open").length`)));
    let open = [];
    let settled = null;
    let bestTotal = 0;
    let bestAt = 0;
    while (!stoppedBy && Date.now() - lastJoin < WAIT_SECONDS * 1000) {
      open = await linked();
      const total = open.reduce((a, b) => a + b, 0);
      if (total > bestTotal) { bestTotal = total; bestAt = (Date.now() - lastJoin) / 1000; }
      if (open.every((n, index) => n >= wanted(index))) { settled = Date.now(); break; }
      const u = sample();
      console.log(`  ${Math.round((Date.now() - lastJoin) / 1000)}s: links per person ${Math.min(...open)}-${Math.max(...open)} of ${want}; ${u.gib} GiB, ${u.cores} cores, ${u.free}% free`);
      await sleep(5000);
    }
    sample();

    // What the first person's own Chrome costs once everything is quiet (a device of its own).
    let device = null;
    if (ONE_DEVICE && settled && !stoppedBy) {
      await sleep(30_000);
      const u = usage([browsers[0].chrome.pid]);
      await pages[0].call("Page.bringToFront");
      const openPeopleMs = await pages[0].ev(`new Promise((done) => { const b = [...document.querySelectorAll("button")].find((x) => x.offsetParent && x.textContent.trim().startsWith("People")); const t = performance.now(); b.click(); requestAnimationFrame(() => requestAnimationFrame(() => done(Math.round(performance.now() - t)))); })`).catch(() => null);
      const res = await pages[0].call("Runtime.evaluate", { expression: `new Promise((done) => { const b = [...document.querySelectorAll("button")].find((x) => x.offsetParent && x.textContent.trim().startsWith("Chats")); b?.click(); requestAnimationFrame(() => { const t = performance.now(); [...document.querySelectorAll("button")].find((x) => x.offsetParent && x.textContent.trim().startsWith("People")).click(); requestAnimationFrame(() => requestAnimationFrame(() => done(Math.round(performance.now() - t)))); }); })`, awaitPromise: true, returnByValue: true });
      device = { chromeGiB: u.gib, chromeCoresIdle: u.cores, showPeopleListMs: res.result.value ?? openPeopleMs, pageHeapMiB: +((await pages[0].ev(`performance.memory.usedJSHeapSize`)) / 1048576).toFixed(1) };
    }

    // One group message from the first person to everyone.
    let groupSeconds = null;
    let groupReached = null;
    if (settled) {
      const first = pages[0];
      const press = (label) => first.ev(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.offsetParent && (x.textContent.trim().startsWith(${JSON.stringify(label)}) || x.getAttribute("aria-label") === ${JSON.stringify(label)})); if (!b) return false; b.click(); return true; })()`);
      const waitFor = async (label) => { for (let t = 0; t < 200; t++) { if (await press(label)) return true; await sleep(100); } return false; };
      await first.call("Page.bringToFront");
      await waitFor("People");
      await waitFor("New group");
      for (let t = 0; t < 100 && !(await first.ev(`!!document.getElementById("group-name")`)); t++) await sleep(100);
      await first.ev(`(() => { const e = document.getElementById("group-name"); e.value = "Everyone"; e.dispatchEvent(new Event("input", { bubbles: true })); document.querySelectorAll("input[type=checkbox]").forEach((c) => c.click()); })()`);
      await waitFor("Create group");
      await sleep(3000);
      await waitFor("Groups");
      for (let t = 0; t < 100 && !(await first.ev(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.offsetParent && x.textContent.includes("Everyone")); b?.click(); return !!b; })()`)); t++) await sleep(100);
      for (let t = 0; t < 100 && !(await first.ev(`!!document.querySelector('[contenteditable="true"]')`)); t++) await sleep(100);
      await first.ev(`(() => { const e = document.querySelector('[contenteditable="true"]'); e.focus(); document.execCommand("insertText", false, "hello everyone"); })()`);
      await sleep(300);
      const sentAt = Date.now();
      await waitFor("Send message");
      let got = [];
      for (let t = 0; t < 120; t++) {
        got = await Promise.all(pages.slice(1).map((p) => p.ev(`window.__lc.gotGroupMessage`)));
        if (got.every(Boolean)) break;
        await sleep(500);
      }
      groupReached = got.filter(Boolean).length;
      if (groupReached === want) groupSeconds = +((Math.max(...got) - sentAt) / 1000).toFixed(2);
      sample();
    }

    const spread = {};
    for (const n of open) spread[n] = (spread[n] ?? 0) + 1;
    console.log(`links open per person at the end (links: people):`, JSON.stringify(spread));
    const stats = await Promise.all(pages.map((p) => p.ev(`({ sent: window.__lc.sent, refused: window.__lc.refused, heap: performance.memory ? performance.memory.usedJSHeapSize : 0, states: window.__lc.pcs.reduce((a, pc) => (a[pc.connectionState] = (a[pc.connectionState] || 0) + 1, a), {}), errors: window.__lc.errors.slice(0, 2) })`)));
    const sum = (k) => stats.reduce((a, s) => a + s[k], 0);
    const states = {};
    for (const s of stats) for (const [k, v] of Object.entries(s.states)) states[k] = (states[k] ?? 0) + v;
    const result = {
      people: count,
      joined: pages.length,
      perBrowser: PER_BROWSER,
      mode: ONE_DEVICE ? "one device in a full room" : "full mesh on this computer",
      linkedEveryone: settled !== null && pages.length === count,
      device,
      secondsAfterLastJoin: settled ? +((settled - lastJoin) / 1000).toFixed(1) : null,
      fewestLinksAtEnd: open.length ? Math.min(...open) : 0,
      linkEndsBest: bestTotal,
      linkEndsBestAtSeconds: +bestAt.toFixed(0),
      linkEndsWanted: wantedTotal,
      groupMessageReached: groupReached,
      groupMessageSeconds: groupSeconds,
      framesPerPerson: Math.round(sum("sent") / Math.max(1, pages.length)),
      mostFramesOnePerson: Math.max(0, ...stats.map((s) => s.sent)),
      framesRefused: sum("refused"),
      connectionStates: states,
      errors: [...new Set(stats.flatMap((s) => s.errors))].slice(0, 5),
      heapMiBPerTab: +(sum("heap") / Math.max(1, pages.length) / 1048576).toFixed(1),
      peakChromeGiB: peak.gib,
      peakChromeCores: peak.cores,
      peakLoad: peak.load,
      lowestFreeMemoryPercent: peak.minFree,
      stoppedBy,
      totalSeconds: +((Date.now() - started) / 1000).toFixed(1),
    };
    return result;
  } catch (error) {
    sample();
    return { people: count, joined: pages.length, linkedEveryone: false, stoppedBy: stoppedBy ?? String(error.message), framesRefused: 0, peakChromeGiB: peak.gib, peakChromeCores: peak.cores, peakLoad: peak.load, lowestFreeMemoryPercent: peak.minFree };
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
  console.log(JSON.stringify(r, null, 2));
  if (process.env.KEEP) {
    mkdirSync(path.join(ROOT, "results"), { recursive: true });
    const file = path.join(ROOT, "results", `${process.env.KEEP}.json`);
    const computer = { cores: cpus().length, memoryGiB: Math.round(totalmem() / 1073741824), platform: process.platform };
    writeFileSync(file, JSON.stringify({ date: new Date().toISOString(), computer, results }, null, 2) + "\n");
  }
}
process.exit(results.every((r) => r.linkedEveryone && r.framesRefused === 0) ? 0 : 1);
