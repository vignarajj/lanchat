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
import {
  ROOT, run, check, roomWith, openGroup, setPageInit, addChromeArgs, browserPid, setServerRoot, startServer, stopServer,
  killServer, sleep,
} from "./lib.mjs";

const MINUTES = Number(process.env.SOAK_MINUTES) || 32;
const LABEL = process.env.SOAK_LABEL || "source";
const NICKS = ["Ana", "Ben", "Cal", "Dan", "Eve", "Fay", "Gus", "Hal", "Ivy", "Jon"];
const SMALL = ["Ben", "Cal", "Dan", "Eve", "Fay"];
const LONG = "The quick brown fox jumps over the lazy dog. ".repeat(600); // about 27,000 characters
const TICK_MS = 5000;

if (process.env.SOAK_ROOT) setServerRoot(path.resolve(process.env.SOAK_ROOT));
// Each person's app would be in front on their own device.
addChromeArgs("--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows");
// Connections are counted through weak references, so counting them does not keep them alive.
setPageInit(`(() => {
  const seen = (window.__pcs = []);
  const Native = window.RTCPeerConnection;
  window.RTCPeerConnection = function (...a) { const pc = new Native(...a); seen.push(new WeakRef(pc)); return pc; };
  window.RTCPeerConnection.prototype = Native.prototype;
})();`);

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
      const tx = db.transaction(["groups", "messages"]);
      const groups = tx.objectStore("groups").getAll();
      const messages = tx.objectStore("messages").getAll();
      tx.oncomplete = () => {
        const out = {};
        for (const g of groups.result) out[g.name] = messages.result.filter((m) => m.conversationId === g.id && !m.system).map((m) => [m.id, m.text.length]);
        db.close();
        done(out);
      };
    };
  })`);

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
  const sent = { Builders: 0, "Small crew": 0, long: 0 };
  const samples = [await sample(people, 0)];
  let tick = 0;
  let nextSample = 60_000;
  let downUntil = 0;
  let reloads = 0;
  let nextReload = length / 8;
  let failures = 0;

  while (Date.now() - started < length) {
    const at = Date.now() - started;
    const due = restarts.find((r) => !r.done && at >= r.at);
    if (due) {
      due.done = true;
      console.log(`  ${Math.round(at / 1000)}s: server ${due.how === "kill" ? "killed" : "stopped"}`);
      await (due.how === "kill" ? killServer() : stopServer());
      downUntil = Date.now() + 20_000; // messages keep going while it is down
    }
    if (downUntil && Date.now() >= downUntil) {
      await startServer();
      downUntil = 0;
      console.log(`  ${Math.round((Date.now() - started) / 1000)}s: server back`);
    }
    // Someone closes and reopens their page, and has to catch up.
    if (at >= nextReload && !downUntil) {
      const p = people[(reloads * 3 + 1) % people.length];
      reloads += 1;
      nextReload += length / 8;
      await p.reload();
      await sleep(1500);
      await p.has("Invite with QR code", 60000);
      console.log(`  ${Math.round(at / 1000)}s: ${p.nick} reloaded`);
    }

    const small = tick % 3 === 2;
    const name = small ? "Small crew" : "Builders";
    const who = byNick[small ? SMALL[tick % SMALL.length] : NICKS[tick % NICKS.length]];
    try {
      await openGroup(who, name);
      if (tick % 24 === 7) {
        await who.insert(`long ${tick} ${LONG}`);
        await who.press("Send message");
        sent.long += 1;
      } else {
        await who.say(`soak ${tick} from ${who.nick}`);
      }
      sent[name] += 1;
    } catch (error) {
      failures += 1;
      console.log(`  ${Math.round(at / 1000)}s: ${who.nick} could not send: ${String(error.message).split("\n")[0]}`);
    }
    tick += 1;

    if (Date.now() - started >= nextSample) {
      samples.push(await sample(people, Math.round(nextSample / 60_000)));
      nextSample += 60_000;
    }
    await sleep(Math.max(0, started + tick * TICK_MS - Date.now()));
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
    const all = new Map();
    for (const nick of members) for (const [id, size] of everything[nick][name] ?? []) all.set(id, size);
    const missing = Object.fromEntries(members.map((nick) => [nick, all.size - (everything[nick][name] ?? []).length]).filter(([, n]) => n > 0));
    const long = [...all.values()].filter((size) => size > LONG.length).length;
    messages[name] = { sent: sent[name], held: all.size, long, missing };
    check(`${name}: every message sent is somewhere (${all.size} of ${sent[name]})`, all.size === sent[name]);
    check(`${name}: every member holds all of them`, Object.keys(missing).length === 0);
  }
  check("long messages arrived whole", messages.Builders.long + messages["Small crew"].long === sent.long);
  check("nobody failed to send", failures === 0);
  check("all three restarts happened", restarts.every((r) => r.done));
  check("every link is open at the end (90 link ends)", last.connectedEnds === 90);
  check("no leftover connections pile up", last.otherLinks <= 5);

  const third = Math.max(1, Math.floor(samples.length / 3));
  const early = median(samples.slice(1, 1 + third).map((s) => s.heapMiBMedian));
  const late = median(samples.slice(-third).map((s) => s.heapMiBMedian));
  check(`page memory stays level (median ${early} MiB early, ${late} MiB late)`, late <= early * 2);

  mkdirSync(path.join(ROOT, "results"), { recursive: true });
  writeFileSync(
    path.join(ROOT, "results", `soak-${LABEL}.json`),
    JSON.stringify({ date: new Date().toISOString(), minutes: MINUTES, bundle: !!process.env.SOAK_ROOT, people: NICKS.length, restarts: restarts.length, reloads, messages, longMessages: sent.long, sendFailures: failures, heapMiBEarly: early, heapMiBLate: late, samples: samples.map(({ pages, ...row }) => row), lastSample: last.pages }, null, 2) + "\n",
  );
});
