// Browser checks for the whole app. Each test file is its own process (see run.mjs) and starts what it
// needs: a server on a free port with a throwaway data folder, one headless Chrome with its own profile
// and debugging port, and one isolated browser context per person (own storage, own identity).
// Nothing is shared between runs, so two runs can never meet. No dependency beyond the `ws` module the
// server already uses and a Chrome on the machine (CHROME=/path to choose one).
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WebSocket = createRequire(path.join(ROOT, "server/package.json"))("ws");
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const OUT = process.env.E2E_OUT ?? path.join(ROOT, "e2e-output");
let testName = "test";

// ---------- server ----------
let server;
let port = 0;
let dataDir = "";
let host = "localhost";
/** Open the app by another name (the browser must be told where it leads; see hostname.e2e.mjs). */
export function setHost(name) {
  host = name;
}
export const origin = () => `https://${host}:${port}`;

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port: found } = probe.address();
      probe.close(() => resolve(found));
    });
  });
}

/** Starts the server; with `fresh` on a new data folder, otherwise on the one already in use. */
let serverRoot = ROOT;
/**
 * Run the server (and the app it serves) from another checkout, such as an older release, on the same
 * port and data folder. Browsers keep what they stored, so this is how an upgrade or a rollback is tried.
 */
export function setServerRoot(dir) {
  serverRoot = dir;
}

export async function startServer({ fresh = false, env = {} } = {}) {
  if (port === 0) port = await freePort();
  if (fresh || !dataDir) {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    dataDir = mkdtempSync(path.join(tmpdir(), "lanchat-e2e-data-"));
  }
  // A release bundle (scripts/package.mjs) has the server built into one file.
  const entry = existsSync(path.join(serverRoot, "server.mjs")) ? ["server.mjs"] : ["--import", "tsx", "server/serve.ts"];
  server = spawn("node", entry, {
    cwd: serverRoot,
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, CERT_DIR: process.env.E2E_CERT_DIR ?? path.join(ROOT, "certs"), ONE_USER_PER_IP: "off", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 150 && !log.includes("app + signaling"); i++) await sleep(100);
  if (!log.includes("app + signaling")) throw new Error(`the server did not start:\n${log}`);
}

export async function stopServer() {
  if (!server) return;
  const gone = new Promise((r) => server.once("exit", r));
  server.kill("SIGTERM");
  await gone;
  server = undefined;
}

/** A crash, not a stop: the process is killed with no chance to say goodbye. */
export async function killServer() {
  if (!server) return;
  const gone = new Promise((r) => server.once("exit", r));
  server.kill("SIGKILL");
  await gone;
  server = undefined;
}

// ---------- Chrome ----------
const extraChromeArgs = [];
/** More switches for the browser of this run (call before run()). */
export function addChromeArgs(...args) {
  extraChromeArgs.push(...args);
}
/** The browser's process id, to add up what it costs the computer. */
export const browserPid = () => chrome?.pid;
function chromeBinary() {
  if (process.env.CHROME) return process.env.CHROME;
  const known = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  ];
  for (const candidate of known) if (existsSync(candidate)) return candidate;
  for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"]) {
    try {
      return execFileSync("which", [name], { encoding: "utf8" }).trim();
    } catch {
      // try the next name
    }
  }
  throw new Error("no Chrome found; set CHROME to a Chrome, Chromium or Edge binary");
}

let chrome;
let profileDir = "";
let ws;
let seq = 0;
const pending = new Map();
const people = [];
export const problems = [];
// Noise that is expected: a stopped server, a refused request the test makes on purpose.
const EXPECTED = /401|403|429|404|Failed to load resource|WebSocket|ERR_CONNECTION|net::ERR/;

async function launch() {
  profileDir = mkdtempSync(path.join(tmpdir(), "lanchat-e2e-chrome-"));
  const args = [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profileDir}`,
    "--ignore-certificate-errors",
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    ...(process.env.CI ? ["--no-sandbox"] : []),
    ...extraChromeArgs,
    "about:blank",
  ];
  const file = path.join(profileDir, "DevToolsActivePort");
  // A busy machine can take a while to start Chrome; one slow start is tried again before giving up.
  for (let attempt = 1; attempt <= 2 && !existsSync(file); attempt++) {
    chrome = spawn(chromeBinary(), args, { stdio: "ignore" });
    for (let i = 0; i < 300 && !existsSync(file); i++) await sleep(100);
    if (!existsSync(file)) chrome.kill("SIGKILL");
  }
  if (!existsSync(file)) throw new Error("Chrome did not open its debugging port");
  const [debugPort, debugPath] = readFileSync(file, "utf8").split("\n");
  ws = new WebSocket(`ws://127.0.0.1:${debugPort}${debugPath}`, { maxPayload: 256 * 1024 * 1024 });
  await new Promise((res, rej) => {
    ws.once("open", res);
    ws.once("error", rej);
  });
  ws.on("message", (data) => {
    const m = JSON.parse(data);
    if (m.id) {
      const waiting = pending.get(m.id);
      pending.delete(m.id);
      if (!waiting) return;
      return m.error ? waiting.reject(new Error(`${waiting.method}: ${m.error.message}`)) : waiting.resolve(m.result);
    }
    if (m.method === "Runtime.exceptionThrown") {
      problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    } else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
      problems.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
    } else if (m.method === "Log.entryAdded" && m.params.entry.level === "error") {
      problems.push(m.params.entry.text);
    }
  });
}

const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject, method });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

// ---------- a person ----------
export const BTN = (text) =>
  `[...document.querySelectorAll("button")].find((b) => b.offsetParent && (b.textContent.trim().startsWith(${JSON.stringify(text)}) || b.getAttribute("aria-label") === ${JSON.stringify(text)}))`;

let pageInit = "";
/** A script every page opened from now on runs before the app does (to set up a browser's answers). */
export function setPageInit(source) {
  pageInit = source;
}

async function person(nick) {
  const { browserContextId } = await send("Target.createBrowserContext");
  await send("Browser.grantPermissions", { browserContextId, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] });
  const newTab = async () => {
    const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    return personOn(nick, (method, params) => send(method, params, sessionId));
  };
  // `newTab` opens a second tab of the same browser: the same storage and identity.
  return Object.assign(await newTab(), { newTab });
}

/**
 * The helpers for one tab. `call` sends a DevTools command to it, so a tab reached some other way (a
 * phone's browser over USB, see pilot-android.mjs) is driven like any other.
 */
export async function personOn(nick, call) {
  for (const domain of ["Runtime", "Log", "Page", "DOM"]) await call(`${domain}.enable`);
  if (pageInit) await call("Page.addScriptToEvaluateOnNewDocument", { source: pageInit });
  // Every frame that arrives on a data channel is noted (kind, who, when), so a check that fails
  // because something never arrived can say whether it reached the page at all.
  await call("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      const log = (window.__frames = []);
      const t0 = Date.now();
      let channels = 0;
      const kindOf = (data) => {
        if (typeof data !== "string") return ["binary", "", ""];
        try { const f = JSON.parse(data); return [f.kind, String(f.sender || "").slice(0, 5), String(f.via || "").slice(0, 5)]; } catch { return ["text", "", ""]; }
      };
      const add = (entry) => { log.push(entry); if (log.length > 600) log.shift(); };
      const note = (how, dc) => {
        const id = ++channels;
        dc.__id = id;
        add([Date.now() - t0, how + "-open?", id, dc.readyState, "", ""]);
        dc.addEventListener("open", () => add([Date.now() - t0, "open", id, "open", "", ""]));
        dc.addEventListener("close", () => add([Date.now() - t0, "close", id, "closed", "", ""]));
        dc.addEventListener("message", (e) => add([Date.now() - t0, "recv", id, ...kindOf(e.data)]));
      };
      const send = RTCDataChannel.prototype.send;
      RTCDataChannel.prototype.send = function (data) {
        const [kind, from, via] = kindOf(data);
        add([Date.now() - t0, "send:" + this.readyState, this.__id || 0, kind, from, via]);
        return send.call(this, data);
      };
      const Native = window.RTCPeerConnection;
      if (!Native) return;
      window.RTCPeerConnection = function (...args) {
        const pc = new Native(...args);
        pc.addEventListener("datachannel", (e) => note("in", e.channel));
        const create = pc.createDataChannel.bind(pc);
        pc.createDataChannel = (...a) => { const dc = create(...a); note("out", dc); return dc; };
        return pc;
      };
      window.RTCPeerConnection.prototype = Native.prototype;
      Object.setPrototypeOf(window.RTCPeerConnection, Native);
    })()`,
  });
  // E2E_SLOW=4 makes every page four times slower, to see how a check behaves on a slow machine.
  if (Number(process.env.E2E_SLOW) > 1) await call("Emulation.setCPUThrottlingRate", { rate: Number(process.env.E2E_SLOW) });

  const me = {
    nick,
    call,
    async ev(expression) {
      const r = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`${nick}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}\n${expression.slice(0, 300)}`);
      return r.result.value;
    },
    async until(expression, label = expression, ms = 10000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (await me.ev(expression)) return;
        await sleep(100);
      }
      throw new Error(`${nick} timed out: ${label}`);
    },
    body: () => me.ev(`document.body?.innerText ?? ""`),
    /** True when this text shows up in time, false when it does not. */
    async gets(text, ms = 10000) {
      try {
        await me.until(`(document.body?.innerText ?? "").includes(${JSON.stringify(text)})`, text, ms);
        return true;
      } catch {
        return false;
      }
    },
    has: (text, ms) => me.until(`(document.body?.innerText ?? "").includes(${JSON.stringify(text)})`, `text “${text}”`, ms),
    can: (text) => me.ev(`!!(${BTN(text)}) && !(${BTN(text)}).disabled`),
    async set(id, value) {
      await me.until(`!!document.getElementById(${JSON.stringify(id)})`, `field ${id}`);
      await me.ev(`(() => { const e = document.getElementById(${JSON.stringify(id)}); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    },
    async setByLabel(label, value) {
      await me.until(`!!document.querySelector('[aria-label="${label}"]')`, `field ${label}`);
      await me.ev(`(() => { const e = document.querySelector('[aria-label="${label}"]'); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    },
    async press(text) {
      await me.until(`!!(${BTN(text)}) && !(${BTN(text)}).disabled`, `button “${text}”`);
      await me.ev(`(${BTN(text)}).click()`);
      await sleep(350);
    },
    async type(value) {
      await me.ev(`document.querySelector('[aria-label="Message"]').focus()`);
      const lines = value.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (i) await me.key("Enter", 8);
        if (lines[i]) await call("Input.insertText", { text: lines[i] });
      }
    },
    async key(key, modifiers = 0) {
      const base = { key, code: key, windowsVirtualKeyCode: key === "Enter" ? 13 : 27, modifiers };
      await call("Input.dispatchKeyEvent", { type: "keyDown", ...base, ...(key === "Enter" ? { text: "\r" } : {}) });
      await call("Input.dispatchKeyEvent", { type: "keyUp", ...base });
      await sleep(80);
    },
    async say(value) {
      await me.type(value);
      await me.press("Send message");
    },
    /** Puts a long text in the message box in one go, the way a paste or dictation would. */
    async insert(value) {
      await me.ev(`(() => { const t = document.querySelector('[aria-label="Message"]'); t.focus(); document.execCommand("insertText", false, ${JSON.stringify(value)}); })()`);
      await sleep(400);
    },
    async view(width, height, scheme = "dark") {
      await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 700 });
      await call("Emulation.setTouchEmulationEnabled", { enabled: width < 700 });
      await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
      await sleep(250);
    },
    async goto(url) {
      await call("Page.navigate", { url });
    },
    async reload() {
      // Page.reload returns before navigation commits. Matching the previous page's
      // room header here can send the next keystroke to a document being discarded.
      const loader = async () => (await call("Page.getFrameTree")).frameTree.frame.loaderId;
      const previous = await loader();
      await call("Page.reload", {});
      const deadline = Date.now() + 15000;
      while (await loader() === previous) {
        if (Date.now() > deadline) throw new Error(`${nick} timed out waiting for a new document`);
        await sleep(50);
      }
      await me.until('document.readyState !== "loading"', "reloaded document");
    },
    async shot(name) {
      await sleep(200);
      const { data } = await call("Page.captureScreenshot", { format: "png" });
      const dir = path.join(OUT, testName);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, `${name}.png`), Buffer.from(data, "base64"));
    },
    /** Gives a file chooser input a file from disk (the input is found by selector). */
    async file(selector, filePath) {
      const { root } = await call("DOM.getDocument", { depth: 0 });
      const { nodeId } = await call("DOM.querySelector", { nodeId: root.nodeId, selector });
      if (!nodeId) throw new Error(`${nick}: no ${selector}`);
      await call("DOM.setFileInputFiles", { nodeId, files: [filePath] });
    },
  };
  people.push(me);
  return me;
}

// ---------- shared steps ----------
/** A new person on the join screen with a nickname filled in. */
export async function open(nick, width = 1280, height = 800, scheme = "dark") {
  const p = await person(nick);
  await p.view(width, height, scheme);
  await p.goto(`${origin()}/`);
  await p.until(`!!document.getElementById("nick")`, "join screen");
  await p.set("nick", nick);
  return p;
}

export async function setUpAdmin(p, passcode = "246810") {
  // The admin's screen is a page of its own; nothing on the main page leads to it.
  await p.goto(`${origin()}/admin`);
  await p.set("admin-new", passcode);
  await p.set("admin-again", passcode);
  await p.press("Set passcode");
  await p.until(`!!(${BTN("Sign out of admin")})`, "signed in as admin");
}

/** From the admin panel: adds a room with this code. */
export async function addRoom(p, name, code = "") {
  // Right after a refresh or sign-in the form may not be drawn yet.
  await p.until(`!!document.querySelector('[aria-label="New room name"]')`, "the add room form");
  await p.ev(`(() => { for (const [sel, v] of [['[aria-label="New room name"]', ${JSON.stringify(name)}], ['[aria-label="Room code (optional)"]', ${JSON.stringify(code)}]]) { const e = document.querySelector(sel); e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); } document.querySelector('[aria-label="New room name"]').closest("form").requestSubmit(); })()`);
  if (code) await p.has(code);
}

/** The PIN the checks give every person. */
export const PIN = "135790";

/** A name the server does not know yet is asked to choose a PIN, typed twice. */
export async function choosePin(p, pin = PIN) {
  await p.until(`!!document.getElementById("pin-again")`, "the new PIN fields");
  await p.set("pin", pin);
  await p.set("pin-again", pin);
  await p.press("Join room");
  await sleep(600);
}

/** Presses Join for this code, choosing a PIN if asked. Any other answer is left for the caller to check. */
export async function joinRoom(p, code) {
  // A page that was reloaded or left for /admin has lost the name typed into it.
  await p.until(`!!document.getElementById("nick")`, "join screen");
  await p.ev(`(() => { const e = document.getElementById("nick"); if (e && !e.value) { e.value = ${JSON.stringify(p.nick)}; e.dispatchEvent(new Event("input", { bubbles: true })); } })()`);
  await p.set("code", code);
  // The button only says "Connecting…" once the app has got itself ready, which on a slow machine takes a
  // second or more. Watch from before the press, or that quiet moment passes for an answer to the join.
  await p.ev(`(() => { window.__tried = false; new MutationObserver((_, seen) => { if ([...document.querySelectorAll("button")].some((b) => /^(Connecting|Reconnecting)/.test(b.textContent.trim()))) { window.__tried = true; seen.disconnect(); } }).observe(document.body, { subtree: true, childList: true, characterData: true }); })()`);
  await p.press("Join room");
  await p.until(`window.__tried || !!document.getElementById("pin-again") || !document.getElementById("code")`, "the join to start").catch(() => {});
  await sleep(600);
  await p.until(`![...document.querySelectorAll("button")].some((b) => /^(Connecting|Reconnecting)/.test(b.textContent.trim()))`, "an answer to the join");
  if (await p.ev(`!!document.getElementById("pin-again")`)) await choosePin(p);
}

/** Admin makes a room, closes the panel; everyone then joins it. Returns the people. */
export async function roomWith(code, nicks, { admin = nicks[0] } = {}) {
  const first = await open(admin);
  await setUpAdmin(first);
  await addRoom(first, "Test room", code);
  await first.press("Close");
  const rest = [];
  for (const nick of nicks.filter((n) => n !== admin)) rest.push(await open(nick));
  const everyone = [first, ...rest];
  for (const p of everyone) await joinRoom(p, code);
  return everyone;
}

export const room = (p) => p.ev(`JSON.parse(sessionStorage.getItem("lanchat.resume.v1") || "{}").room ?? ""`);

/** Opens the direct chat with someone, from People. */
export async function directChat(p, nick) {
  await p.press("People");
  await p.has(nick);
  await sleep(500);
  await p.press(`Message ${nick}`);
  await p.until(`!!document.querySelector('[contenteditable="true"]')`, `chat with ${nick}`);
  // Sending needs the link to be open, and on a slow machine it opens a few seconds later.
  await p.has("Online", 30000);
}

/** The creator makes a group of everyone ticked, from People. */
export async function createGroup(p, name, { expect } = {}) {
  await p.press("People");
  if (expect) await p.has(expect);
  await p.press("New group");
  await p.set("group-name", name);
  await p.ev(`document.querySelectorAll("input[type=checkbox]").forEach((c) => c.click())`);
  await p.press("Create group");
  await sleep(1500);
}

/** Opens a group from the Groups list. (Never name a group after a menu item such as "Files".) */
export async function openGroup(p, name) {
  await p.press("Groups");
  // The group reaches a member a moment after it is made; wait for it rather than guess.
  await p.until(`[...document.querySelectorAll("button")].some((b) => b.offsetParent && b.textContent.includes(${JSON.stringify(name)}))`, `group ${name} in the list`, 30000);
  await p.ev(`[...document.querySelectorAll("button")].find((b) => b.offsetParent && b.textContent.includes(${JSON.stringify(name)})).click()`);
  await sleep(500);
}

// ---------- files to send ----------
let fixtureDir = "";
/** A file on disk for a test to attach; removed when the run ends. */
export function fixture(name, content) {
  if (!fixtureDir) fixtureDir = mkdtempSync(path.join(tmpdir(), "lanchat-e2e-files-"));
  const file = path.join(fixtureDir, name);
  writeFileSync(file, content);
  return file;
}

/** A plain coloured PNG, big enough for the app to treat as a picture. */
export function png(size = 96, [r, g, b] = [30, 120, 220]) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  const row = Buffer.alloc(1 + size * 3);
  for (let x = 0; x < size; x++) row.set([r, g, b], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- running ----------
const checks = [];
export function check(name, ok) {
  checks.push({ name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
}

/** Runs one scenario: server and browser up, scenario, report, everything cleaned up. */
export async function run(name, scenario) {
  testName = name;
  let failed = false;
  try {
    await startServer({ fresh: true });
    await launch();
    await scenario();
  } catch (error) {
    failed = true;
    console.error(error?.stack ?? error);
  } finally {
    const real = problems.filter((p) => !EXPECTED.test(p));
    if (real.length > 0) {
      failed = true;
      console.log("FAIL page problems:", JSON.stringify(real));
    }
    if (checks.some((c) => !c.ok)) failed = true;
    // A failed check leaves a picture of every screen as it was.
    if (failed) {
      for (const p of people) await p.shot(`end-${p.nick}`).catch(() => {});
      // What each page received on its data channels, newest last (frame kinds only, never text).
      for (const p of people) {
        const frames = await p.ev(`JSON.stringify((window.__frames || []).filter((f) => f[3] !== "binary" && f[3] !== "typing" && !/^group-(typing|ack)$/.test(f[3])).slice(-90).map((f) => f.join(" ")))`).catch(() => "[]");
        console.log(`data-channel log of ${p.nick} [ms, event, channel#, kind or state, sender, via]:\n${JSON.parse(frames).join("\n")}`);
      }
    }
    if (checks.length === 0 && !failed) {
      failed = true;
      console.log("FAIL the test made no checks");
    }
    try {
      ws?.close();
    } catch {
      // already closed
    }
    if (chrome) {
      const closed = new Promise((r) => chrome.once("exit", r));
      chrome.kill();
      await Promise.race([closed, sleep(5000)]);
    }
    await stopServer().catch(() => {});
    // Cleaning up must never decide the result.
    for (const dir of [dataDir, profileDir, fixtureDir]) {
      if (dir) {
        try {
          rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        } catch {
          // a temporary folder left behind is harmless
        }
      }
    }
    process.exit(failed ? 1 : 0);
  }
}
