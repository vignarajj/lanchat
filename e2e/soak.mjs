// A long run: ten people and two groups talking for half an hour while the server is stopped or killed
// three times and people reload now and then. Memory and connections are sampled every minute; at the
// end every member of a group must hold every message of it.
//
//   pnpm --filter @lanchat/app build && node e2e/soak.mjs
//
//   SOAK_MINUTES=32    how long (default 32)
//   SOAK_LABEL=name    the numbers go to results/soak-<name>.json (default "source")
//   SOAK_ROOT=dir      serve from an unpacked release bundle instead of this checkout
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { auditDelivery } from "./soak-checks.mjs";
import {
  ROOT, run, check, roomWith, openGroup, setPageInit, addChromeArgs, browserPid, setServerRoot, startServer, stopServer,
  killServer, sleep,
} from "./lib.mjs";

const MINUTES = Number(process.env.SOAK_MINUTES ?? 32);
if (!Number.isInteger(MINUTES) || MINUTES < 5 || MINUTES > 240) throw new Error("SOAK_MINUTES must be 5–240");
const LABEL = process.env.SOAK_LABEL || "source";
if (!/^[a-zA-Z0-9._-]+$/.test(LABEL)) throw new Error("Invalid SOAK_LABEL");
const NICKS = ["Ana", "Ben", "Cal", "Dan", "Eve", "Fay", "Gus", "Hal", "Ivy", "Jon"];
const SMALL = ["Ben", "Cal", "Dan", "Eve", "Fay"];
const LONG = "The quick brown fox jumps over the lazy dog. ".repeat(600).trimEnd();
// Hold message volume roughly constant to compare long sessions to the 32-minute baseline.
const TICK_MS = Math.max(5000, Math.ceil(MINUTES * 60_000 / 384));

if (process.env.SOAK_ROOT) setServerRoot(path.resolve(process.env.SOAK_ROOT));
// Each person's app would be in front on their own device.
addChromeArgs("--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows");
// Connections are counted through weak references, so counting them does not keep them alive.
const COUNT_LINKS = `(() => {
  const seen = (window.__pcs = []);
  const Native = window.RTCPeerConnection;
  window.RTCPeerConnection = function (...a) { const pc = new Native(...a); seen.push(new WeakRef(pc)); return pc; };
  window.RTCPeerConnection.prototype = Native.prototype;
})();`;
// What happened on each link of this page, to explain a message that goes missing: the device proof and
// greeting each way, every group message and acknowledgement, opening and closing. Kept over reloads.
const TRACE = `(() => {
  const load = Date.now();
  const trace = [[load, "0", "load"]];
  const all = () => [...JSON.parse(sessionStorage.getItem("soak.trace") || "[]"), ...trace];
  addEventListener("pagehide", () => sessionStorage.setItem("soak.trace", JSON.stringify(all())));
  const channels = [];
  window.__soakTrace = all;
  window.__soakChannels = () => channels.map((r) => r.deref()).filter(Boolean).map((dc) => ({ n: dc.__n, state: dc.readyState, peer: dc.__peer, key: dc.__key }));
  const add = (dc, what, id) => trace.push([Date.now(), dc.__n, what, id]);
  const note = (how, data, dc) => {
    if (typeof data !== "string") return;
    try {
      const f = JSON.parse(data);
      if (f.kind === "device-proof") {
        if (how === "recv") dc.__key = f.proof.key.slice(-16);
        add(dc, how + " proof", f.proof.key.slice(-16));
      } else if (f.kind === "hello") {
        if (how === "recv") dc.__peer = f.sender;
        add(dc, how + " hello");
      } else if (f.kind === "group-msg" || f.kind === "group-ack") {
        add(dc, how + " " + f.kind.slice(6), f.kind === "group-ack" ? f.ackId : f.id);
      }
    } catch {}
  };
  const watch = (dc) => {
    if (dc.__n) return dc;
    dc.__n = (load % 1000000) + "." + channels.push(new WeakRef(dc));
    dc.addEventListener("open", () => add(dc, "open"));
    dc.addEventListener("close", () => add(dc, "closed"));
    dc.addEventListener("message", (e) => note("recv", e.data, dc));
    return dc;
  };
  const Counted = window.RTCPeerConnection;
  window.RTCPeerConnection = function (...a) {
    const pc = new Counted(...a);
    // Registered before the app's own handlers, so the first frame of a link is seen too.
    pc.addEventListener("datachannel", (e) => watch(e.channel));
    const create = pc.createDataChannel.bind(pc);
    pc.createDataChannel = (...b) => watch(create(...b));
    return pc;
  };
  window.RTCPeerConnection.prototype = Counted.prototype;
  const send = RTCDataChannel.prototype.send;
  RTCDataChannel.prototype.send = function (data) {
    note("send", data, watch(this));
    return send.call(this, data);
  };
})();`;
setPageInit(COUNT_LINKS + TRACE);

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** Creates a group of just these people (null: everyone listed). */
async function makeGroup(p, name, nicks) {
  await p.press("People");
  await p.press("New group");
  await p.set("group-name", name);
  await p.ev(`document.querySelectorAll("input[type=checkbox]").forEach((c) => {
    const who = ${JSON.stringify(nicks)};
    if (!who || who.some((n) => c.closest("label")?.textContent.includes(n))) c.click();
  })`);
  await p.press("Create group");
  await sleep(1500);
}

async function sample(people, minute) {
  const pages = [];
  for (const p of people) {
    await p.call("HeapProfiler.collectGarbage");
    const counters = await p.call("Memory.getDOMCounters");
    const state = await p.ev(`(() => {
      const links = {};
      for (const ref of window.__pcs || []) { const pc = ref.deref(); if (pc && pc.connectionState !== "closed") links[pc.connectionState] = (links[pc.connectionState] || 0) + 1; }
      return { heap: performance.memory.usedJSHeapSize, links };
    })()`);
    pages.push({
      nick: p.nick,
      heapMiB: +(state.heap / 1048576).toFixed(1),
      connected: state.links.connected ?? 0,
      otherLinks: Object.entries(state.links).filter(([k]) => k !== "connected").reduce((a, [, v]) => a + v, 0),
      domNodes: counters.nodes,
      listeners: counters.jsEventListeners,
    });
  }
  // Memory of the whole browser: its processes and theirs.
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,rss="], { encoding: "utf8" }).trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
  const mine = new Set([browserPid()]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [pid, ppid] of rows) if (mine.has(ppid) && !mine.has(pid)) { mine.add(pid); grew = true; }
  }
  const browserGiB = +(rows.filter(([pid]) => mine.has(pid)).reduce((a, [, , rss]) => a + rss, 0) / 1048576).toFixed(2);
  const row = {
    minute,
    heapMiBMedian: median(pages.map((x) => x.heapMiB)),
    heapMiBMax: Math.max(...pages.map((x) => x.heapMiB)),
    connectedEnds: pages.reduce((a, x) => a + x.connected, 0),
    otherLinks: pages.reduce((a, x) => a + x.otherLinks, 0),
    domNodesMax: Math.max(...pages.map((x) => x.domNodes)),
    listenersMax: Math.max(...pages.map((x) => x.listeners)),
    browserGiB,
  };
  console.log(`  minute ${minute}: heap ${row.heapMiBMedian}/${row.heapMiBMax} MiB, links ${row.connectedEnds} (+${row.otherLinks} other), DOM ${row.domNodesMax}, listeners ${row.listenersMax}, browser ${row.browserGiB} GiB`);
  return { ...row, pages };
}

/** Every group message this browser holds, by group name. */
const held = (p) =>
  p.ev(`new Promise((done, fail) => {
    const open = indexedDB.open("lanchat");
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(["groups", "messages", "keys"]);
      const content = tx.objectStore("keys").get("content");
      const groups = tx.objectStore("groups").getAll();
      const messages = tx.objectStore("messages").getAll();
      tx.onabort = () => fail(tx.error);
      tx.oncomplete = () => {
        db.close();
        const { kek, iv: wrapIv, wrapped } = content.result;
        const unwrapped = crypto.subtle.decrypt({ name: "AES-GCM", iv: wrapIv, additionalData: new TextEncoder().encode("lanchat-content-key-1") }, kek, wrapped)
          .then(raw => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]));
        const read = async m => {
          if (!m.sealed || m.text !== "") throw Error("Expected encrypted message");
          const { iv, bytes } = m.sealed;
          const context = ["lanchat-content-2", "messages", m.id, m.conversationId, m.direction, m.senderId, m.authorId ?? null, m.seq];
          const additionalData = new TextEncoder().encode(JSON.stringify(context));
          const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData }, await unwrapped, bytes);
          return [m.id, JSON.parse(new TextDecoder().decode(clear)).text, m.state, m.receipts, m.senderId];
        };
        Promise.all(groups.result.map(async g => [g.name, await Promise.all(messages.result
          .filter(m => m.conversationId === g.id && !m.system).map(read))]))
          .then(entries => done(Object.fromEntries(entries)), fail);
      };
    };
  })`);

/** What this page saw of one message, and of every link it has or had to the other person. */
const linkStory = async (p, id, other, otherKey, started) => {
  const [trace, channels] = await p.ev(`[window.__soakTrace(), window.__soakChannels()]`);
  const seconds = (at) => ((at - started) / 1000).toFixed(1);
  const theirs = new Set(trace.filter((t) => t[2] === "recv proof" && t[3] === otherKey).map((t) => t[1]));
  for (const c of channels) if (c.peer === other || (c.state === "open" && !c.peer && !c.key)) theirs.add(c.n);
  const load = Math.max(...trace.filter((t) => t[2] === "load").map((t) => t[0])) % 1000000;
  return {
    message: trace.filter((t) => t[3] === id).map((t) => `${seconds(t[0])}s ${t[2]} on ${t[1]}`),
    links: [...theirs].slice(-6).map((n) => {
      const now = channels.find((c) => c.n === n);
      const events = trace.filter((t) => t[1] === n && !/ (msg|ack)$/.test(t[2])).map((t) => `${seconds(t[0])} ${t[2]}`);
      return `${n}${now ? ` (now ${now.state}${now.peer ? "" : ", never greeted"})` : n.startsWith(`${load}.`) ? " (gone)" : " (before a reload)"}: ${events.join(", ")}`;
    }),
    warnings: await p.ev(`(document.body.innerText.match(/.*(verify|Device key|storage problem).*/gi) || []).join(" | ")`),
  };
};

await run(`soak-${LABEL}`, async () => {
  const people = await roomWith("SOAK24", NICKS);
  const byNick = Object.fromEntries(people.map((p) => [p.nick, p]));
  await byNick.Ana.press("People");
  await byNick.Ana.has("9 of 9 connected", 60000);
  await makeGroup(byNick.Ana, "Builders", null);
  await makeGroup(byNick.Ben, "Small crew", SMALL);
  for (const p of people) await openGroup(p, "Builders");
  for (const nick of SMALL) await openGroup(byNick[nick], "Small crew");

  const started = Date.now();
  const length = MINUTES * 60_000;
  const restarts = [0.25, 0.5, 0.75].map((f, i) => ({ at: f * length, how: i === 1 ? "stop" : "kill", done: false }));
  const sent = { Builders: [], "Small crew": [] };
  let longMessages = 0;
  const samples = [await sample(people, 0)];
  let tick = 0;
  let nextSample = 60_000;
  let downUntil = 0;
  let reloads = 0;
  // Offset reloads so they cannot always coincide with the three server outages.
  const reloadInterval = length / 8;
  let nextReload = reloadInterval / 2;
  let failures = 0;
  const sentAt = new Map();

  while (Date.now() - started < length) {
    const at = Date.now() - started;
    const due = restarts.find((r) => !r.done && at >= r.at);
    if (due) {
      due.done = true;
      console.log(`  ${Math.round(at / 1000)}s: server ${due.how === "kill" ? "killed" : "stopped"}`);
      await (due.how === "kill" ? killServer() : stopServer());
      downUntil = Date.now() + 20_000; // messages keep going while it is down
    }
    // Someone closes and reopens their page, and has to catch up.
    if (at >= nextReload && !downUntil) {
      const p = people[(reloads * 3 + 1) % people.length];
      reloads += 1;
      nextReload += reloadInterval;
      await p.reload();
      await sleep(1500);
      await p.has("Invite with QR code", 60000);
      console.log(`  ${Math.round(at / 1000)}s: ${p.nick} reloaded`);
    }

    const small = tick % 3 === 2;
    const name = small ? "Small crew" : "Builders";
    const who = byNick[small ? SMALL[tick % SMALL.length] : NICKS[tick % NICKS.length]];
    const long = tick % 24 === 7;
    const text = long ? `long ${tick} ${LONG}` : `soak ${tick} from ${who.nick}`;
    try {
      await openGroup(who, name);
      if (long) {
        await who.insert(text);
        await who.press("Send message");
        longMessages++;
      } else {
        await who.say(text);
      }
      sent[name].push(text);
      sentAt.set(text, { s: Math.round(at / 1000), by: who.nick });
    } catch (error) {
      failures += 1;
      console.log(`  ${Math.round(at / 1000)}s: ${who.nick} could not send: ${String(error.message).split("\n")[0]}`);
    }
    tick += 1;

    if (Date.now() - started >= nextSample) {
      samples.push(await sample(people, Math.round(nextSample / 60_000)));
      nextSample += 60_000;
    }
    // Keep a 20-second outage from stretching to a full tick during long runs.
    const nextTick = started + Math.min(tick * TICK_MS, length);
    if (downUntil && downUntil <= nextTick) {
      await sleep(Math.max(0, downUntil - Date.now()));
      await startServer();
      downUntil = 0;
      console.log(`  ${Math.round((Date.now() - started) / 1000)}s: server back`);
    }
    await sleep(Math.max(0, nextTick - Date.now()));
  }
  if (downUntil) await startServer();

  // Let the last messages and catch-ups land.
  await sleep(60_000);
  const last = await sample(people, MINUTES + 1);
  samples.push(last);

  const everything = {};
  for (const p of people) everything[p.nick] = await held(p);
  const groups = { Builders: NICKS, "Small crew": SMALL };
  const messages = {};
  for (const [name, members] of Object.entries(groups)) {
    const copies = Object.fromEntries(members.map((nick) => [nick, everything[nick][name] ?? []]));
    const report = auditDelivery(sent[name], copies);
    messages[name] = report;
    check(`${name}: all members hold exactly ${report.sent} intact messages with consistent ids`, Object.keys(report.issues).length === 0);
    // Name what is missing: when it was sent, by whom, and what the sender's copy says about it.
    const lost = [];
    for (const nick of members) {
      const have = new Set(copies[nick].map((row) => row[1]));
      for (const text of sent[name]) {
        if (have.has(text)) continue;
        const { s, by } = sentAt.get(text);
        const own = everything[by][name]?.find((row) => row[1] === text);
        const receipts = Object.values(own?.[3] ?? {});
        lost.push({ nick, text: text.slice(0, 30), by, s, senderState: own?.[2] ?? "not stored", pending: receipts.filter((r) => r !== "delivered").length });
      }
    }
    if (lost.length) {
      console.log(`  missing in ${name}: ${JSON.stringify(lost)}`);
      await sleep(180_000);
      const later = {};
      for (const nick of new Set(lost.map((x) => x.nick))) later[nick] = new Set((await held(byNick[nick]))[name]?.map((row) => row[1].slice(0, 30)));
      console.log(`  still missing three minutes later: ${lost.filter((x) => !later[x.nick].has(x.text)).length} of ${lost.length}`);
      for (const x of lost.slice(0, 4)) {
        const own = everything[x.by][name]?.find((row) => row[1].slice(0, 30) === x.text);
        if (!own) continue;
        const idOf = (nick) => everything[nick][name]?.find((row) => row[1].startsWith("soak ") && row[1].endsWith(` from ${nick}`))?.[4];
        const keyOf = async (nick) => (await byNick[nick].ev(`window.__soakTrace().find((t) => t[2] === "send proof")?.[3]`));
        console.log(`  ${x.nick} never got "${x.text}" (${own[0]}); ${x.by} still waits for ${x.pending}`);
        for (const [me, them] of [[x.by, x.nick], [x.nick, x.by]]) {
          console.log(`    ${me}, about ${them}: ${JSON.stringify(await linkStory(byNick[me], own[0], idOf(them), await keyOf(them), started))}`);
        }
      }
      // Does a new connection bring them? That says whether they were only never offered again.
      for (const nick of Object.keys(later)) await byNick[nick].reload();
      await sleep(45_000);
      const again = {};
      for (const nick of Object.keys(later)) again[nick] = new Set((await held(byNick[nick]))[name]?.map((row) => row[1].slice(0, 30)));
      console.log(`  still missing after they reconnected: ${lost.filter((x) => !again[x.nick].has(x.text)).length} of ${lost.length}`);
    }
  }
  check("long messages exercised", longMessages > 0);
  check("nobody failed to send", failures === 0);
  check("all eight reloads happened", reloads === 8);
  check("all three restarts happened", restarts.every((r) => r.done));
  check("every client has nine open links at the end", last.pages.every((page) => page.connected === NICKS.length - 1));
  check("no leftover connections pile up", last.otherLinks <= 5);

  const third = Math.max(1, Math.floor(samples.length / 3));
  const early = median(samples.slice(1, 1 + third).map((s) => s.heapMiBMedian));
  const late = median(samples.slice(-third).map((s) => s.heapMiBMedian));
  check(`page memory stays level (median ${early} MiB early, ${late} MiB late)`, late <= early * 2);

  mkdirSync(path.join(ROOT, "results"), { recursive: true });
  writeFileSync(
    path.join(ROOT, "results", `soak-${LABEL}.json`),
    JSON.stringify({ date: new Date().toISOString(), minutes: MINUTES, bundle: !!process.env.SOAK_ROOT, people: NICKS.length, restarts: restarts.filter((r) => r.done).length, reloads, messages, longMessages, sendFailures: failures, heapMiBEarly: early, heapMiBLate: late, samples: samples.map(({ pages, ...row }) => row), lastSample: last.pages }, null, 2) + "\n",
  );
});
