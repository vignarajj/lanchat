// Gate-1 cross-device (§0.2) CDP driver: Mac (Chromium at :9333) <-> Pixel 3 (Jelly webview at :9223 via adb forward).
// XDEV_DIR=ab -> Mac offers/sends; XDEV_DIR=ba -> phone offers/sends.
// XDEV_MODE=probe -> dump both states and exit.
import { writeFileSync } from "node:fs";
import WebSocket from "ws";

const DIR = process.env.XDEV_DIR || "ab";
const PROBE = process.env.XDEV_MODE === "probe";
const ROOM = "PY0599";
const MAC_PORT = 9333; // spike Chromium instance (user-data-dir .spike-chrome)
const PHONE_PORT = 9223; // adb forward -> webview_devtools_remote_<pid>
const N_CONNECT_CYCLES = 10;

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

const connectPage = async (targetId, port) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/devtools/page/${targetId}`);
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
  return { ev, consoleLines };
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

const listPages = async (port) => {
  const r = await fetch(`http://127.0.0.1:${port}/json/list`);
  return (await r.json()).filter((t) => t.type === "page" && t.title.startsWith("LAN Chat"));
};

const dump = `JSON.stringify((function(){ try { const s = window.__spike; if (!s) return { err: 'no spike' }; return {
  selfId: s.selfId, room: s.room, nick: s.nick,
  btnJoinDisabled: document.getElementById('btnJoin').disabled,
  btnLeaveDisabled: document.getElementById('btnLeave').disabled,
  roomField: document.getElementById('room').value, nickField: document.getElementById('nick').value,
  peers: [...s.peers.entries()].map(([id, p]) => [id, { nick: p.nick, dc: p.dc && p.dc.readyState, firstMs: p.firstMs, pairType: p.pairType, offered: !!p.offered, wasOfferer: !!p.wasOfferer }]),
  rows: s.run ? [...s.run.rows.values()].map(r => ({ test: r.test, to: r.to, sent: r.sent, acked: r.acked, dupes: r.dupes, notes: r.notes, sha: r.sha })) : null,
  log: [...document.querySelectorAll('#log li')].slice(0, 40).map(li => li.textContent) }; } catch (e) { return { err: String(e && e.message) }; } })())`;

// some() intentionally: the receiving side accumsulates stale closed peer
// entries when the other side cycles; require at least one live channel.
// some() on an empty list is false, so an empty roster never passes vacuously.
const openPeersOk = `[...window.__spike.peers.values()].length > 0 && [...window.__spike.peers.values()].some(p => p.dc && p.dc.readyState === 'open')`;
// Leave/Join detection counts log lines ('left room' / 'joined as') because the
// async 'signaling closed' entry lands after 'left room' and shifts the newest-first order.
const logCount = (needle) => `(function(){ return [...document.querySelectorAll('#log li')].filter(li => li.textContent.includes('${needle}')).length; })()`;
const afterCount = async (page, needle, baseline) => await until(async () => {
  const n = await page.ev(logCount(needle));
  return typeof n === "number" && n > baseline;
}, 8000, 150, `log ${needle}`);
const openFirst = `[...window.__spike.peers.values()].filter(p => p.dc && p.dc.readyState === 'open').map(p => ({ firstMs: p.firstMs, pairType: p.pairType, nick: p.nick }))`;

const run = async () => {
  const macList = await listPages(MAC_PORT);
  const phoneList = await listPages(PHONE_PORT);
  if (macList.length < 1) throw new Error("no MAC spike page on :" + MAC_PORT);
  if (phoneList.length < 1) throw new Error("no PHONE spike page on :" + PHONE_PORT);
  const M = await connectPage(macList[macList.length - 1].id, MAC_PORT);
  const P = await connectPage(phoneList[phoneList.length - 1].id, PHONE_PORT);
  console.log("pages mac=%s phone=%s", macList[macList.length - 1].id.slice(0, 8), phoneList[phoneList.length - 1].id.slice(0, 8));

  if (PROBE) {
    console.log("MAC", await M.ev(dump));
    console.log("PHONE", await P.ev(dump));
    process.exit(0);
  }

  // Mac side: fresh reload + join (reload safe on desktop).
  await M.ev("location.reload()");
  await until(() => M.ev(`!!document.getElementById('room') && typeof window.__spike !== 'undefined'`), 10000, 200, "mac reload");
  const joinExpr = (nick) => `(function(){ const b = document.getElementById('btnJoin'); if (b.disabled) return 'JOINBTN-DISABLED'; document.getElementById('room').value = '${ROOM}'; document.getElementById('nick').value = '${nick}'; b.click(); return 'clicked'; })()`;
  await M.ev(joinExpr("opMac"));
  await until(() => M.ev(`window.__spike && window.__spike.selfId`), 10000, 200, "mac joined");

  // Phone side: never reload. If already in the same room, keep it; otherwise join.
  const p0 = JSON.parse(await P.ev(dump));
  if (!p0.selfId || p0.room !== ROOM) {
    await P.ev(joinExpr("op63"));
    await until(() => P.ev(`window.__spike && window.__spike.selfId`), 15000, 250, "phone joined");
  }
  console.log("joined room %s mac=%s phone=%s", ROOM, await M.ev(`window.__spike.selfId`), JSON.parse(await P.ev(dump)).selfId);

  const macIsOfferer = DIR === "ab";
  const sender = macIsOfferer ? M : P;
  const receiver = macIsOfferer ? P : M;
  const senderNick = macIsOfferer ? "opMac" : "op63";

  // --- 10 connect cycles: (re)offer, open, record firstMs+pairType from both sides.
  const cycles = [];
  for (let i = 1; i <= N_CONNECT_CYCLES; i++) {
    if (macIsOfferer) {
      await M.ev(`document.getElementById('btnOffer').click()`);
    } else {
      await P.ev(`document.getElementById('btnOffer').click()`);
    }
    await until(async () => {
      const a = await sender.ev(openPeersOk);
      const b = await receiver.ev(openPeersOk);
      return a && b;
    }, 30000, 300, `cycle ${i} dc open cross-device`);
    const sFirst = JSON.parse(await sender.ev(`JSON.stringify(${openFirst})`));
    const rFirst = JSON.parse(await receiver.ev(`JSON.stringify(${openFirst})`));
    cycles.push({ cycle: i, senderOpen: sFirst, receiverOpen: rFirst });
    console.log("CYCLE %d ok sender=%s receiver=%s", i, JSON.stringify(sFirst), JSON.stringify(rFirst));
    if (i < N_CONNECT_CYCLES && macIsOfferer) {
      // Only the Mac cycles (leave+rejoin). Phone stays connected the whole time.
      const baseL = await M.ev(logCount("left room"));
      await M.ev(`document.getElementById('btnLeave').click()`);
      await afterCount(M, "left room", baseL);
      const baseJ = await M.ev(logCount("joined as"));
      await M.ev(joinExpr("opMac"));
      await afterCount(M, "joined as", baseJ);
    } else if (i < N_CONNECT_CYCLES) {
      // ba: phone leaves so its peer table is clean; both rejoin fresh.
      const sBaseL = await sender.ev(logCount("left room"));
      await sender.ev(`document.getElementById('btnLeave').click()`);
      await afterCount(sender, "left room", sBaseL);
      const rBaseL = await receiver.ev(logCount("left room"));
      await receiver.ev(`document.getElementById('btnLeave').click()`);
      await afterCount(receiver, "left room", rBaseL);
      const rBaseJ = await receiver.ev(logCount("joined as"));
      await receiver.ev(joinExpr("opMac"));
      await afterCount(receiver, "joined as", rBaseJ);
      const sBaseJ = await sender.ev(logCount("joined as"));
      await sender.ev(joinExpr("op63"));
      await afterCount(sender, "joined as", sBaseJ);
    }
  }
  // ba path: after last cycle, reopen if the last leave/rejoin left no channel.
  await until(async () => {
    const a = await sender.ev(openPeersOk);
    const b = await receiver.ev(openPeersOk);
    if (!a || !b) {
      await sender.ev(`document.getElementById('btnOffer').click()`).catch(() => {});
      return false;
    }
    return true;
  }, 30000, 500, "final channel open");

  // --- Text run on the open channel.
  await sender.ev(`document.getElementById('n').value = 100; document.getElementById('btnText').click()`);
  await until(async () => {
    const r = await sender.ev(`window.__spike.results.filter(x => x.test === 'text').length > 0 && window.__spike.results.filter(x => x.test === 'text').every(x => x.acked === x.total && x.sent === x.total)`);
    return r === true;
  }, 60000, 300, "text acks complete cross-device");
  console.log("TEXT ok");

  // --- File run on the open channel.
  await sender.ev(`document.getElementById('fileSize').value = 25; document.getElementById('btnFile').click()`);
  await until(async () => {
    const r = await sender.ev(`window.__spike.results.some(x => x.test === 'file' && String(x.sha).startsWith('match'))`);
    return r === true;
  }, 300000, 800, "file sha match cross-device");
  console.log("FILE ok");

  const out = {
    kind: "phase0-gate1-mac-android", direction: DIR, room: ROOM, exportedAt: new Date().toISOString(),
    offerer: macIsOfferer ? "opMac" : "op63", answerer: macIsOfferer ? "op63" : "opMac",
    senderDevice: macIsOfferer ? "mac" : "android-pixel3",
    connectCycles: cycles,
    macState: JSON.parse(await M.ev(dump)),
    phoneState: JSON.parse(await P.ev(dump)),
    senderConsole: sender.consoleLines.slice(-40),
    receiverConsole: receiver.consoleLines.slice(-40),
  };
  const path = `results/mac-android-gate1-${DIR}.json`;
  writeFileSync(path, JSON.stringify(out, null, 2));
  console.log("WROTE", path);

  await M.ev(`window.__spike && document.getElementById('btnLeave').click()`);
  await P.ev(`window.__spike && document.getElementById('btnLeave').click()`);
  process.exit(0);
};

run().catch((e) => { console.error("DRIVER FAILED:", e.message); process.exit(1); });
