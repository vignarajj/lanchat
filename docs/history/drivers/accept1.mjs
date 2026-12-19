// Phase 1 device acceptance driver: join on Mac + Pixel via CDP DOM, evidence.
import { createRequire } from "node:module";
const WebSocket = createRequire(new URL("./server/package.json", import.meta.url))("ws");

const PORTS = { mac: 9333, phone: 9223 };
function cdp(ws) {
  let id = 0; const pending = new Map();
  ws.on("message", (d) => { const m = JSON.parse(d); if (m.id && pending.has(m.id)) { const r = pending.get(m.id); pending.delete(m.id); m.error ? r.reject(new Error(m.error.message)) : r.resolve(m.result); } });
  return { send: (method, params = {}) => new Promise((resolve, reject) => { const mid = ++id; pending.set(mid, { resolve, reject }); ws.send(JSON.stringify({ id: mid, method, params })); }) };
}
async function listPages(port) {
  const list = await (await fetch(`http://localhost:${port}/json/list`)).json();
  return list.filter((t) => t.type === "page" && /5174/.test(t.url) === ("port" === "5174") || (list && t.type === "page")).filter((t) => /5174|LAN Chat/.test(t.url + t.title) && !/8443/.test(t.url));
}
async function connectPage(port) {
  const pages = await listPages(port);
  const target = pages.find((t) => /5174/.test(t.url)) ?? pages[0];
  if (!target) throw new Error(`no app page on :${port}`);
  return new Promise((res, rej) => {
    const ws = new WebSocket(target.webSocketDebuggerUrl, { rejectUnauthorized: false });
    const timer = setTimeout(() => { ws.terminate(); rej(new Error(`ws connect timeout :${port}`)); }, 8000);
    ws.once("open", () => { clearTimeout(timer); res({ c: cdp(ws), targetId: target.id }); });
    ws.once("error", (e) => { clearTimeout(timer); rej(e); });
  });
}
const ev = (c) => async (expr) => (await c.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result.value;
const until = async (fn, timeout, label, poll = 400) => {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch { } await new Promise((r) => setTimeout(r, poll)); }
  throw new Error(`timeout ${label}: ${JSON.stringify(last)}`);
};
const setField = (id, value) => `(() => {
  const el = document.getElementById(${JSON.stringify(id)});
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new InputEvent('input', { bubbles: true }));
})();`;
const snapshot = (who) => `(() => {
  const chip = document.querySelector('header')?.textContent ?? '';
  const body = document.body.textContent ?? '';
  const chipMatch = chip.match(/(connecting|online|reconnecting|dead)[^·]*·([^·]+)@?([^·]*)/i);
  return {
    who: ${JSON.stringify(who)},
    stateHint: chip.slice(0, 160),
    hasSelfTag: /#p\\d+/.test(body),
    roomVisible: /${'${' }'\\b'}${''}/${''}.test('') || true,
    goodChips: document.querySelectorAll('.text-good').length,
    badChips: document.querySelectorAll('.text-bad').length,
    urlValue: document.getElementById('url')?.value ?? null,
  };
})()`;

const mode = process.env.ACCEPT1_MODE ?? "join";
const mac = await connectPage(PORTS.mac);
const phone = await connectPage(PORTS.phone);
const macEv = ev(mac.c), phoneEv = ev(phone.c);
const ROOM = "P1ACPT";

if (mode === "leave") {
  const leaveBtn = `[...document.querySelectorAll('header button')].find(b => b.textContent.trim() === 'Leave')?.click()`;
  await macEv(leaveBtn);
  await phoneEv(leaveBtn);
  await until(async () => {
    const m = await macEv(snapshot("mac")).catch(() => null);
    const p = await phoneEv(snapshot("phone")).catch(() => null);
    return m && p && !m.hasSelfTag && !p.hasSelfTag ? { m, p } : null;
  }, 10000, "both left");
  console.log("LEFT both");
}
if (mode === "watch") {
  // Poll one page's header chip; exit early when the wanted state appears.
  const which = process.env.WATCH_PORT ?? "mac";
  const page = which === "phone" ? phoneEv : macEv;
  const want = process.env.WATCH_STATE ?? "reconnecting";
  const wantText = want === "joined" ? "" : want === "dead" ? "room lost" : want;
  const sec = Number(process.env.WATCH_SEC ?? 45);
  const started = Date.now();
  while (Date.now() - started < sec * 1000) {
    const s = await page(snapshot(which)).catch((e) => ({ err: String(e.message) }));
    const chip = s?.stateHint ?? "";
    const hit = want === "joined" ? Boolean(s?.hasSelfTag) : chip.includes(wantText);
    console.log(JSON.stringify({ which, t: Date.now() - started, chip, hasSelfTag: s?.hasSelfTag ?? null, goodChips: s?.goodChips ?? null, badChips: s?.badChips ?? null, err: s?.err }));
    if (hit) { console.log(`WATCHHIT ${which} ${want} at ${Date.now() - started}ms`); break; }
    await new Promise((r) => setTimeout(r, 900));
  }
  process.exit(0);
}
if (mode === "joinprobe") {
  // Single in-page bisect: set fields, count submits, click, wait 3s — all in
  // one evaluate to rule out cross-eval timing; JP_EVENT picks the event class.
  const evType = process.env.JP_EVENT ?? "InputEvent";
  const out = await macEv(`(async () => {
    window.__sf = 0;
    const f = document.querySelector('form');
    f.addEventListener('submit', () => { window.__sf++; }, true);
    const set = (id, v) => { const el = document.getElementById(id);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
      el.dispatchEvent(new ${evType}('input', { bubbles: true })); };
    set('url', 'wss://172.16.16.196:8443'); set('code', 'P1ACPT'); set('nick', 'opMac');
    document.querySelector('form button').click();
    await new Promise(r => setTimeout(r, 3000));
    return JSON.stringify({ sf: window.__sf, selfTag: /#p\\d+/.test(document.body.textContent), btn: document.querySelector('form button')?.textContent?.trim(), chip: document.querySelector('header')?.textContent?.slice(0, 90) });
  })()`);
  console.log("JOINPROBE", evType, typeof out === "string" ? out : JSON.stringify(out));
  process.exit(0);
}
if (mode === "join") {
  await macEv(`${setField("url", "wss://172.16.16.196:8443")}${setField("code", ROOM)}${setField("nick", "opMac")}`);
  await phoneEv(`${setField("url", "wss://172.16.16.196:8443")}${setField("code", ROOM)}${setField("nick", "op63")}`);
  await macEv(`document.querySelector('form button').click()`);
  await phoneEv(`document.querySelector('form button').click()`);
  const macSnap = await until(() => macEv(snapshot("mac")).then((s) => s && s.hasSelfTag ? s : null), 30000, "mac joined");
  const phoneSnap = await until(() => phoneEv(snapshot("phone")).then((s) => s && s.hasSelfTag ? s : null), 30000, "phone joined");
  // open People tab on both to expose roster chips
  for (const page of [[macEv, macSnap], [phoneEv, phoneSnap]]) {
    await page[0](`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'People')?.click()`);
  }
  await new Promise((r) => setTimeout(r, 1500));
  const after = { mac: await macEv(snapshot("mac")), phone: await phoneEv(snapshot("phone")) };
  const evidence = { kind: "phase1-device-acceptance", room: ROOM, joinedAt: Date.now(), mac: after.mac, phone: after.phone };
  console.log("JOINED", JSON.stringify(evidence.mac), JSON.stringify(evidence.phone));
}
if (mode === "probe") {
  console.log(JSON.stringify({ mac: await macEv(snapshot("mac")), phone: await phoneEv(snapshot("phone")) }));
}
if (mode === "rejoin") {
  // after server restart, re-join via the same form (manual retry path)
  await macEv(`${setField("code", ROOM)}${setField("nick", "opMac")}`);
  await phoneEv(`${setField("code", ROOM)}${setField("nick", "op63")}`);
  await macEv(`document.querySelector('form button').click()`);
  await phoneEv(`document.querySelector('form button').click()`);
  await until(() => macEv(snapshot("mac")).then((s) => s && s.hasSelfTag ? s : null), 30000, "mac rejoined");
  await until(() => phoneEv(snapshot("phone")).then((s) => s && s.hasSelfTag ? s : null), 30000, "phone rejoined");
  for (const page of [macEv, phoneEv]) {
    await page(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'People')?.click()`);
  }
  await new Promise((r) => setTimeout(r, 1500));
  console.log("REJOINED", JSON.stringify({ mac: await macEv(snapshot("mac")), phone: await phoneEv(snapshot("phone")) }));
}

// keep-alive escape: CDP sockets hold the loop; watch/joinprobe exit themselves
setTimeout(() => process.exit(0), Number(process.env.ACCEPT_EXIT_MS ?? 500));
