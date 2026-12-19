// Gate-1 (§0.2) CDP driver: one direction per run — MAC_GATE dir=ab|ba node .gate1.mjs
// Requires spike Chrome instance on :9333 (pnpm dev server must be running).
import { readFileSync, writeFileSync } from "node:fs";
import WebSocket from "ws";

const DIR = (process.env.MAC_GATE_DIR || "ab");
const SUF = String(Date.now()).slice(-4);
const ROOM = "MK" + SUF;
const PORT = 9333;

const cdp = (ws) => {
  let id = 0;
  const pending = new Map();
  ws.on("message", (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending.has(m.id)) pending.get(m.id)(m);
  });
  return {
    ws,
    send(method, params = {}) {
      return new Promise((resolve, reject) => {
        const mid = ++id;
        pending.set(mid, (m) => (m.error ? reject(new Error(method + ": " + JSON.stringify(m.error))) : resolve(m.result)));
        ws.send(JSON.stringify({ id: mid, method, params }));
      });
    },
  };
};

const connectPage = async (targetId) => {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/devtools/page/${targetId}`);
  await new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); });
  const c = cdp(ws);
  const consoleLines = [];
  await c.send("Runtime.enable");
  c.ws.on("message", (raw) => {
    const m = JSON.parse(raw);
    if (m.method === "Runtime.consoleAPICalled") {
      consoleLines.push(m.params.args.map((a) => a.value ?? a.description ?? a.type).join(" "));
      if (consoleLines.length > 400) consoleLines.shift();
    }
    if (m.method === "Runtime.exceptionThrown") {
      consoleLines.push("EXC " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    }
  });
  const ev = async (expr) => {
    const r = await c.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error("ev: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  };
  return { c, ev, consoleLines };
};

const until = async (fn, timeoutMs, pollMs = 250, label = "cond") => {
  const t0 = Date.now();
  for (;;) {
    let v;
    try { v = await fn(); } catch { v = undefined; }
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) throw new Error("timeout: " + label);
    await new Promise((r) => setTimeout(r, pollMs));
  }
};

const listPages = async () => {
  const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  return (await r.json()).filter((t) => t.type === "page" && t.title.startsWith("LAN Chat"));
};

const dump = (ev) => `JSON.stringify((function(){ try { const s = window.__spike; if (!s) return { err: 'no spike' }; return {
  selfId: s.selfId, room: s.room, iceMode: document.getElementById('iceMode').value,
  peers: [...s.peers.entries()].map(([id, p]) => [id, { nick: p.nick, dc: p.dc && p.dc.readyState, firstMs: p.firstMs, pairType: p.pairType, offered: !!p.offered, wasOfferer: !!p.wasOfferer }]),
  nResults: s.results.length,
  rows: s.run ? [...s.run.rows.values()].map(r => ({ test: r.test, to: r.to, sent: r.sent, acked: r.acked, dupes: r.dupes, notes: r.notes, sha: r.sha })) : null,
  log: [...document.querySelectorAll('#log li')].slice(0, 30).map(li => li.textContent) }; } catch (e) { return { err: String(e && e.message) }; } })())`;

const PROBE = process.env.MAC_GATE_MODE === "probe";

const run = async () => {
  const list = await listPages();
  if (list.length < 2) throw new Error("need 2 spike pages, have " + list.length + " — close stale tabs / create second window first");
  const A = await connectPage(list[0].id);
  const B = await connectPage(list[1].id);
  console.log("pages A=%s B=%s", list[0].id.slice(0, 8), list[1].id.slice(0, 8));

  if (PROBE) {
    for (const [label, p] of [["A", A], ["B", B]]) {
      console.log(label, await p.ev(dump()));
    }
    process.exit(0);
  }

  for (const [label, p] of [["A", A], ["B", B]]) {
    await p.ev("location.reload()");
    await until(() => p.ev(`!!document.getElementById('room') && typeof window.__spike !== 'undefined'`), 10000, 200, label + " reload");
  }

  const joinExpr = (nick) => `(function(){ document.getElementById('room').value = '${ROOM}'; document.getElementById('nick').value = '${nick}'; document.getElementById('btnJoin').click(); })()`;
  await A.ev(joinExpr("opMac"));
  await B.ev(joinExpr("opMac2"));
  await until(() => A.ev(`window.__spike && window.__spike.selfId`), 10000, 200, "A joined");
  await until(() => B.ev(`window.__spike && window.__spike.selfId`), 10000, 200, "B joined");
  console.log("joined room %s A=%s B=%s", ROOM, await A.ev(`window.__spike.selfId`), await B.ev(`window.__spike.selfId`));

  const [offerer, answerer, oNick, aNick] = DIR === "ab" ? [A, B, "opMac", "opMac2"] : [B, A, "opMac2", "opMac"];

  await offerer.ev(`document.getElementById('btnOffer').click()`);
  await until(async () => {
    const a = await offerer.ev(`[...window.__spike.peers.values()].length > 0 && [...window.__spike.peers.values()].every(p => p.dc && p.dc.readyState === 'open')`);
    const b = await answerer.ev(`[...window.__spike.peers.values()].length > 0 && [...window.__spike.peers.values()].every(p => p.dc && p.dc.readyState === 'open')`);
    return a && b;
  }, 15000, 250, "dc open both");
  const channelA = await offerer.ev(dump());
  console.log("CHANNEL [%s→%s] %s", oNick, aNick, channelA);
  await until(() => offerer.ev(`[...window.__spike.peers.values()].length > 0 && [...window.__spike.peers.values()].every(p => p.dc && p.dc.readyState === 'open')`), 10000, 200, "offerer dcs open for real");

  await offerer.ev(`document.getElementById('n').value = 100; document.getElementById('btnText').click()`);
  await until(async () => {
    const r = await offerer.ev(`window.__spike.results.filter(x => x.test === 'text').length > 0 && window.__spike.results.filter(x => x.test === 'text').every(x => x.acked === x.total && x.sent === x.total)`);
    return r === true;
  }, 30000, 300, "text rows exist + acks complete");
  console.log("TEXT-A %s", await offerer.ev(dump()));

  await offerer.ev(`document.getElementById('fileSize').value = 25; document.getElementById('btnFile').click()`);
  await until(async () => {
    const r = await offerer.ev(`window.__spike.results.some(x => x.test === 'file' && String(x.sha).startsWith('match'))`);
    return r === true;
  }, 120000, 500, "file sha match");
  console.log("FILE-A %s", await offerer.ev(dump()));

  const out = {
    kind: "phase0-gate1-macmac", direction: DIR, room: ROOM, exportedAt: new Date().toISOString(),
    offerer: oNick, answerer: aNick,
    offererState: JSON.parse(await offerer.ev(dump())),
    answererState: JSON.parse(await answerer.ev(dump())),
    offererConsole: offerer.consoleLines.slice(-40),
    answererConsole: answerer.consoleLines.slice(-40),
  };
  const path = `results/mac-mac-gate1-${DIR}.json`;
  writeFileSync(path, JSON.stringify(out, null, 2));
  console.log("WROTE", path);

  await A.ev(`window.__spike && document.getElementById('btnLeave').click()`);
  await B.ev(`window.__spike && document.getElementById('btnLeave').click()`);
  process.exit(0);
};

run().catch((e) => { console.error("DRIVER FAILED:", e.message); process.exit(1); });
