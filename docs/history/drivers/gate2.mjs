// Gate-2 driver (§0.3): 5 peers in one room (4 Mac tabs + Pixel 3), creator relay to
// 4 recipients, 25MiB fanout, 6th-peer rejection, server-kill DC independence,
// server restart rejoin, host-kill semantics.
// Phases (GATE2_MODE): setup | relay | file | sixth | dcprobe | rejoin | hostkill | probe
// Room + target ids persist in .gate2-runtime.json across phases.
// Server kill/restart happens in the shell BETWEEN driver phases.
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import WebSocket from "ws";

const MODE = process.env.GATE2_MODE || "probe";
const MAC_PORT = 9333;
const PHONE_PORT = 9223;
const RT_PATH = ".gate2-runtime.json";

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
  return { ev, send: c.send.bind(c), consoleLines, targetId };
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

const httpList = async (port) => {
  const r = await fetch(`http://127.0.0.1:${port}/json/list`);
  return (await r.json()).filter((t) => t.type === "page" && t.title.startsWith("LAN Chat"));
};

const openMacTab = async (url) => {
  const r = await fetch(`http://127.0.0.1:${MAC_PORT}/json/new`, { method: "PUT" });
  const t = await r.json();
  const c = await connectPage(t.id, MAC_PORT);
  await c.send("Page.enable");
  await c.send("Page.navigate", { url });
  await until(() => c.ev(`!!document.getElementById('room') && typeof window.__spike !== 'undefined'`), 10000, 200, "mac tab load");
  return t.id;
};

const dump = `JSON.stringify((function(){ try { const s = window.__spike; if (!s) return { err: 'no spike' }; return {
  selfId: s.selfId, room: s.room, nick: s.nick,
  peers: [...s.peers.entries()].map(([id, p]) => [id, { nick: p.nick, dc: p.dc && p.dc.readyState, firstMs: p.firstMs, pairType: p.pairType, offered: !!p.offered }]),
  rows: s.run ? [...s.run.rows.values()].map(r => ({ test: r.test, to: r.to, sent: r.sent, acked: r.acked, dupes: r.dupes, sha: r.sha })) : null,
  log: [...document.querySelectorAll('#log li')].slice(0, 50).map(li => li.textContent) }; } catch (e) { return { err: String(e && e.message) }; } })())`;

const dcOpen = (n) => `[...window.__spike.peers.values()].filter(p => p.dc && p.dc.readyState === 'open').length >= ${n}`;
const openMeta = `[...window.__spike.peers.values()].filter(p => p.dc && p.dc.readyState === 'open').map(p => ({ firstMs: p.firstMs, pairType: p.pairType, nick: p.nick }))`;
const logCount = (needle) => `(function(){ return [...document.querySelectorAll('#log li')].filter(li => li.textContent.includes('${needle}')).length; })()`;
const afterCount = async (page, needle, baseline, timeout = 15000) => await until(async () => {
  const n = await page.ev(logCount(needle));
  return typeof n === "number" && n > baseline;
}, timeout, 150, `log ${needle}`);
const joinExpr = (room, nick) => `(async function(){ const b = document.getElementById('btnJoin');
  if (b.disabled) { document.getElementById('btnLeave').click();
    for (let i = 0; i < 50 && b.disabled; i++) await new Promise(r => setTimeout(r, 100));
    if (b.disabled) return 'JOINBTN-STILL-DISABLED'; }
  document.getElementById('room').value = '${room}'; document.getElementById('nick').value = '${nick}'; b.click(); return 'clicked'; })()`;

const load = () => existsSync(RT_PATH) ? JSON.parse(readFileSync(RT_PATH, "utf8")) : null;
const save = (rt) => writeFileSync(RT_PATH, JSON.stringify(rt, null, 2));

const connectFleet = async (rt) => {
  const pages = new Map();
  for (const [nick, targetId] of Object.entries(rt.mac)) {
    if (!targetId) continue;
    try {
      pages.set(nick, await connectPage(targetId, MAC_PORT));
    } catch {
      console.log("target dead, skipping %s (%s)", nick, targetId.slice(0, 8));
    }
  }
  if (rt.phone) {
    try {
      pages.set("op63", await connectPage(rt.phone, PHONE_PORT));
    } catch {
      console.log("phone target dead, skipping");
    }
  }
  return pages;
};

const run = async () => {
  const URL_ = "https://172.16.16.196:8443";

  if (MODE === "setup") {
    const rt = { room: "G2" + String(Date.now()).slice(-4), mac: {}, phone: null };
    // 4 Mac tabs
    const existing = await httpList(MAC_PORT);
    const need = 4 - existing.length;
    for (let i = 0; i < need; i++) await openMacTab(URL_);
    let macPages = await httpList(MAC_PORT);
    macPages = macPages.slice(0, 4);
    const nicks = ["opM0", "opM1", "opM2", "opM3"];
    for (let i = 0; i < 4; i++) rt.mac[nicks[i]] = macPages[i].id;
    // phone target: last LAN Chat page on phone
    const plist = await httpList(PHONE_PORT);
    if (plist.length) rt.phone = plist[plist.length - 1].id;
    save(rt);
    const pages = await connectFleet(rt);
    // joins only — tabs are freshly navigated by openMacTab (no reload: a JS
    // reload in a background tab lands late and wipes typed values)
    const joinOrder = ["opM0", "opM1", "opM2", "opM3"];
    for (const nick of joinOrder) {
      const p = pages.get(nick);
      const r = await p.ev(joinExpr(rt.room, nick));
      if (r !== "clicked") throw new Error(`${nick} join refused: ${r}`);
    }
    // phone joins (never reloaded)
    if (rt.phone) {
      const P = pages.get("op63");
      const r = await P.ev(joinExpr(rt.room, "op63"));
      if (r !== "clicked") throw new Error("phone join refused: " + r);
    }
    console.log("room %s — joins sent", rt.room);
    for (const nick of nicks) {
      const p = pages.get(nick);
      await until(() => p.ev(`window.__spike.selfId`), 15000, 250, `${nick} joined`);
    }
    if (rt.phone) await until(() => pages.get("op63").ev(`window.__spike.selfId`), 15000, 250, "phone joined");
    // creator = opM0: offer to all 4 peers
    await pages.get("opM0").ev(`document.getElementById('btnOffer').click()`);
    await until(() => pages.get("opM0").ev(dcOpen(4)), 30000, 300, "creator 4 dcs open");
    // every recipient sees at least one open channel
    for (const nick of ["opM1", "opM2", "opM3", ...(rt.phone ? ["op63"] : [])]) {
      await until(() => pages.get(nick).ev(dcOpen(1)), 30000, 300, `${nick} channel open`);
    }
    console.log("SETUP ok: 5 peers, creator=%s (selfId %s)", await pages.get("opM0").ev(`window.__spike.nick`),
      await pages.get("opM0").ev(`window.__spike.selfId`));
    const meta = JSON.parse(await pages.get("opM0").ev(`JSON.stringify(${openMeta})`));
    console.log("creator open peers:", JSON.stringify(meta));
    process.exit(0);
  }

  const rt = load();
  if (!rt) throw new Error("no runtime state — run GATE2_MODE=setup first");
  const pages = await connectFleet(rt);
  const creator = pages.get("opM0");

  if (MODE === "relay") {
    await creator.ev(`document.getElementById('n').value = 100; document.getElementById('btnText').click()`);
    await until(async () => {
      const rows = await creator.ev(`window.__spike.results.filter(x => x.test === 'text')`);
      return rows.length >= 4 && rows.every(x => x.acked === x.total && x.sent === x.total);
    }, 90000, 400, "relay text acks complete on 4 recipients");
    const rows = await creator.ev(`window.__spike.results.filter(x => x.test === 'text')`);
    console.log("RELAY text ok:", JSON.stringify(rows.map(r => ({ to: r.to, sent: r.sent, acked: r.acked, dupes: r.dupes }))));
    const meta = JSON.parse(await creator.ev(`JSON.stringify(${openMeta})`));
    const out = { kind: "phase0-gate2-relay", room: rt.room, exportedAt: new Date().toISOString(),
      textRows: rows, creatorPeers: meta,
      recipients: Object.fromEntries(await Promise.all(["opM1", "opM2", "opM3", "op63"].filter(n => pages.has(n)).map(async n => [n, JSON.parse(await pages.get(n).ev(dump))]))) };
    writeFileSync("results/gate2-relay.json", JSON.stringify(out, null, 2));
    console.log("WROTE results/gate2-relay.json");
    process.exit(0);
  }

  if (MODE === "file") {
    await creator.ev(`document.getElementById('fileSize').value = 25; document.getElementById('btnFile').click()`);
    await until(async () => {
      const rows = await creator.ev(`window.__spike.results.filter(x => x.test === 'file')`);
      return rows.length >= 4 && rows.every(x => String(x.sha).startsWith("match"));
    }, 900000, 2000, "25MiB sha match on 4 recipients");
    const rows = await creator.ev(`window.__spike.results.filter(x => x.test === 'file')`);
    console.log("FILE ok:", JSON.stringify(rows.map(r => ({ to: r.to, sha: String(r.sha).slice(0, 12) }))));
    const out = { kind: "phase0-gate2-filefanout", room: rt.room, exportedAt: new Date().toISOString(),
      fileRows: rows, creatorPeers: JSON.parse(await creator.ev(`JSON.stringify(${openMeta})`)) };
    writeFileSync("results/gate2-file.json", JSON.stringify(out, null, 2));
    console.log("WROTE results/gate2-file.json");
    process.exit(0);
  }

  if (MODE === "sixth") {
    const tid = await openMacTab(URL_);
    const six = await connectPage(tid, MAC_PORT);
    await six.ev(joinExpr(rt.room, "opM4"));
    await until(async () => {
      const n = await six.ev(logCount("room-full"));
      return typeof n === "number" && n > 0;
    }, 15000, 250, "6th peer room-full");
    const log = await six.ev(`[...document.querySelectorAll('#log li')].slice(0,3).map(li=>li.textContent)`);
    console.log("SIXTH rejected:", JSON.stringify(log));
    await fetch(`http://127.0.0.1:${MAC_PORT}/json/close/${tid}`);
    const out = { kind: "phase0-gate2-sixth-reject", room: rt.room, exportedAt: new Date().toISOString(), sixthLog: log };
    writeFileSync("results/gate2-sixth.json", JSON.stringify(out, null, 2));
    console.log("WROTE results/gate2-sixth.json");
    process.exit(0);
  }

  if (MODE === "dcprobe") {
    // Run AFTER killing the server. DataChannels must stay open; then creator
    // sends a small text burst over DCs alone.
    const states = {};
    for (const nick of [...pages.keys()]) {
      states[nick] = { sigClosedLogged: await pages.get(nick).ev(logCount("signaling closed") + " > 0"), dump: JSON.parse(await pages.get(nick).ev(dump)) };
    }
    await creator.ev(`document.getElementById('n').value = 20; document.getElementById('btnText').click()`);
    await until(async () => {
      const rows = await creator.ev(`window.__spike.results.filter(x => x.test === 'text')`);
      return rows.length >= 4 && rows.every(x => x.acked === x.total && x.sent === x.total);
    }, 90000, 400, "text over DCs with signaling down");
    const rows = await creator.ev(`window.__spike.results.filter(x => x.test === 'text')`);
    console.log("DC-INDEPENDENT text ok:", JSON.stringify(rows.map(r => ({ to: r.to, acked: r.acked }))));
    const out = { kind: "phase0-gate2-serverkill-dc", exportedAt: new Date().toISOString(), room: rt.room, states, dcTextRows: rows };
    writeFileSync("results/gate2-serverkill-dc.json", JSON.stringify(out, null, 2));
    console.log("WROTE results/gate2-serverkill-dc.json");
    process.exit(0);
  }

  if (MODE === "rejoin") {
    // Run AFTER restarting the server (server memory empty). Fresh valid room
    // codes only — codes are exactly 6 chars of [A-Z0-9].
    const rejoinRoom = "RJ" + Date.now().toString(36).toUpperCase().slice(-4);
    const results = {};
    for (const nick of Object.keys(rt.mac)) {
      const p = pages.get(nick);
      const r = await p.ev(joinExpr(rejoinRoom, nick));
      await until(() => p.ev(`window.__spike.selfId`), 15000, 250, `${nick} rejoin selfId`);
      results[nick] = r;
      console.log("REJOIN", nick, r);
    }
    if (rt.phone) {
      const P = pages.get("op63");
      const r = await P.ev(joinExpr(rejoinRoom, "op63"));
      await until(() => P.ev(`window.__spike.selfId && window.__spike.room === '${rejoinRoom}'`), 15000, 250, "phone rejoin");
      results.op63 = r;
      console.log("REJOIN op63", r);
    }
    // wait for creator's roster to include all 4 peers (broadcast ordering
    // races mean btnOffer fired before op63's roster entry was processed)
    await until(async () => {
      const nicks = await pages.get("opM0").ev(`[...window.__spike.peers.values()].map(p => p.nick).sort().join(',')`);
      return nicks === "op63,opM1,opM2,opM3";
    }, 15000, 250, "creator roster settled");
    // nobody auto-offers after a bare re-join: creator re-offers explicitly
    await pages.get("opM0").ev(`document.getElementById('btnOffer').click()`);
    await until(() => pages.get("opM0").ev(dcOpen(4)), 30000, 300, "creator 4 dcs open after rejoin");
    const out = { kind: "phase0-gate2-serverkill-rejoin", exportedAt: new Date().toISOString(), room: rejoinRoom, results,
      creatorPeers: JSON.parse(await creator.ev(`JSON.stringify(${openMeta})`)) };
    writeFileSync("results/gate2-serverkill-rejoin.json", JSON.stringify(out, null, 2));
    console.log("WROTE results/gate2-serverkill-rejoin.json");
    process.exit(0);
  }

  if (MODE === "hostkill") {
    // Close the creator tab (= group host loss). Survivors must log connection failure.
    const survivors = ["opM1", "opM2", "opM3", ...(rt.phone ? ["op63"] : [])];
    const baselines = {};
    for (const nick of survivors) baselines[nick] = Math.max(
      await pages.get(nick).ev(logCount("connection failed")),
      await pages.get(nick).ev(logCount("iceConnectionState failure")),
      await pages.get(nick).ev(logCount("disconnected")));
    await fetch(`http://127.0.0.1:${MAC_PORT}/json/close/${rt.mac.opM0}`);
    await new Promise((r) => setTimeout(r, 4000));
    const observed = {};
    for (const nick of survivors) {
      observed[nick] = {
        connectionFailed: await pages.get(nick).ev(logCount("connection failed")),
        icestate: await pages.get(nick).ev(`[...window.__spike.peers.values()].map(p => p.dc && p.dc.readyState).join(',')`),
      };
      console.log("SURVIVOR", nick, JSON.stringify(observed[nick]));
    }
    const anyNoticed = survivors.every(n => Object.values(observed[n]).some(v => typeof v === "number" && v > baselines[n]) || observed[n].icestate.includes("closed"));
    const out = { kind: "phase0-gate2-hostkill", exportedAt: new Date().toISOString(), room: rt.room, hostWas: "opM0", survivors: observed, survivorsNoticed: anyNoticed };
    writeFileSync("results/gate2-hostkill.json", JSON.stringify(out, null, 2));
    console.log("WROTE results/gate2-hostkill.json", "noticed:", anyNoticed);
    process.exit(0);
  }

  // probe
  if (MODE === "probe" || !MODE) {
    for (const nick of [...pages.keys()]) console.log(nick, JSON.stringify(JSON.parse(await pages.get(nick).ev(dump))));
    process.exit(0);
  }
};

run().catch((e) => { console.error("DRIVER FAILED:", e.message); process.exit(1); });
