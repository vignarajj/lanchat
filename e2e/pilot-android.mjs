// The pilot script (docs/PILOT_SCRIPT.md) with a real Android phone: Chrome on the phone is driven over
// USB, "Server" and "Laptop" are headless Chrome on this computer, and the server is a throwaway one.
// The phone reaches it over Wi-Fi, so turning the phone's Wi-Fi off really does cut it off.
//
//   pnpm pilot:android                 about 10 minutes
//   PILOT_QUICK=1 pnpm pilot:android   short waits and a small file, to check the script itself
//
// Needs: the phone on USB with debugging allowed and Chrome open, on the same Wi-Fi as this computer,
// trusting certs/ca.pem. Environment: ADB (path), ANDROID_SERIAL (which phone), PILOT_ADDRESS (the
// address the phone should use). On the phone it opens one tab, and removes it and its data at the end.
import { execFileSync } from "node:child_process";
import { createHash, randomFillSync } from "node:crypto";
import { closeSync, createReadStream, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, networkInterfaces, tmpdir } from "node:os";
import path from "node:path";
import { BTN, ROOT, check, createGroup, directChat, fixture, joinRoom, openGroup, origin, personOn, problems, roomWith, run, sleep, startServer, stopServer } from "./lib.mjs";

const WebSocket = createRequire(path.join(ROOT, "server/package.json"))("ws");
const QUICK = !!process.env.PILOT_QUICK;
const AWAY = QUICK ? 15_000 : 120_000; // phone locked, or on its home screen
const DOWN = QUICK ? 15_000 : 60_000; // Wi-Fi off, or server stopped
const PICKER = QUICK ? 8_000 : 35_000;
const BIG = QUICK ? 20_000_000 : 500_000_000;
const ROOM = "PLT234";
const CHROME_APP = "com.android.chrome";
const OUT = path.join(process.env.E2E_OUT ?? path.join(ROOT, "e2e-output"), "pilot-android");

// ---------- the phone ----------
const ADB =
  process.env.ADB ??
  [path.join(process.env.ANDROID_HOME ?? path.join(homedir(), "Library/Android/sdk"), "platform-tools/adb")].find((p) => existsSync(p)) ??
  "adb";
const adb = (...args) => execFileSync(ADB, args, { encoding: "utf8" }).trim();
const shell = (command) => adb("shell", command);
const focusedWindow = () => shell("dumpsys window | grep mCurrentFocus || true");
const locked = () => /mDreamingLockscreen=true|mShowingLockscreen=true/.test(shell("dumpsys window | grep -E 'mDreamingLockscreen|mShowingLockscreen' || true")) || /mWakefulness=(Asleep|Dozing)/.test(shell("dumpsys power | grep mWakefulness= || true"));

async function unlock() {
  shell("input keyevent KEYCODE_WAKEUP");
  await sleep(1000);
  shell("wm dismiss-keyguard");
  await sleep(1500);
  if (!locked()) return;
  console.log(">>> UNLOCK THE PHONE NOW (waiting up to 3 minutes)");
  for (let i = 0; i < 180 && locked(); i++) await sleep(1000);
  if (locked()) throw new Error("the phone stayed locked");
}

const chromeToFront = () => shell(`am start -n ${CHROME_APP}/com.google.android.apps.chrome.Main 2>&1`);

let drops = 0; // times the USB link had to be made again
let wifiOff = false;
function wifi(on) {
  shell(`svc wifi ${on ? "enable" : "disable"}`);
  wifiOff = !on;
}
// However the run ends, the phone gets its Wi-Fi back.
process.on("exit", () => {
  if (wifiOff) wifi(true);
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(130));

/** The computer's address on the phone's network. */
function computerAddress() {
  if (process.env.PILOT_ADDRESS) return process.env.PILOT_ADDRESS;
  const phone = /inet (\d+\.\d+\.\d+)\./.exec(shell("ip -4 addr show wlan0 || true"))?.[1];
  if (!phone) throw new Error("the phone is not on Wi-Fi");
  const mine = Object.values(networkInterfaces())
    .flat()
    .find((i) => i.family === "IPv4" && !i.internal && i.address.startsWith(`${phone}.`));
  if (!mine) throw new Error("this computer is not on the phone's Wi-Fi network (set PILOT_ADDRESS to override)");
  return mine.address;
}

/**
 * One new tab in the phone's Chrome. The list of tabs is never asked for: only the tab made here is
 * touched. `away` lets go of it, so that Chrome may freeze it as it would with nobody watching.
 */
async function phoneTab() {
  let ws;
  let port;
  let seq = 0;
  let sessionId;
  let targetId;
  const pending = new Map();

  /** The debugging link to the phone's Chrome, over USB. */
  async function connect() {
    adb("wait-for-device");
    port = adb("forward", "tcp:0", "localabstract:chrome_devtools_remote");
    const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const at = new URL(version.webSocketDebuggerUrl ?? `ws://127.0.0.1:${port}/devtools/browser`).pathname;
    ws = new WebSocket(`ws://127.0.0.1:${port}${at}`, { maxPayload: 256 * 1024 * 1024 });
    await new Promise((resolve, reject) => {
      ws.once("open", resolve);
      ws.once("error", reject);
    });
    ws.on("error", () => {});
    ws.on("message", (data) => {
      const m = JSON.parse(data);
      if (m.id) {
        const waiting = pending.get(m.id);
        pending.delete(m.id);
        if (waiting) m.error ? waiting.reject(new Error(`phone ${waiting.method}: ${m.error.message}`)) : waiting.resolve(m.result);
      } else if (m.method === "Runtime.exceptionThrown") {
        problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
      } else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
        problems.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
      }
    });
    return version;
  }

  const send = (method, params = {}, session) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`phone ${method}: no answer in 60 s`));
      }, 60_000);
      const done = (settle) => (value) => {
        clearTimeout(timer);
        settle(value);
      };
      if (ws.readyState !== WebSocket.OPEN) return done(reject)(new Error(`phone ${method}: the connection is closed`));
      pending.set(id, { resolve: done(resolve), reject: done(reject), method });
      ws.send(JSON.stringify({ id, method, params, sessionId: session }));
    });

  const version = await connect();
  ({ targetId } = await send("Target.createTarget", { url: "about:blank" }));

  /**
   * Holds on to our tab again. The USB link can drop on the way (the computer's adb server restarts,
   * say); the tab and its page stay on the phone, so a new link finds them as they were.
   */
  const attach = async () => {
    if (ws.readyState !== WebSocket.OPEN) {
      for (const waiting of pending.values()) waiting.reject(new Error("phone: the connection dropped"));
      pending.clear();
      await connect();
      drops++;
      console.log("(the USB link to the phone dropped; connected again)");
    }
    ({ sessionId } = await send("Target.attachToTarget", { targetId, flatten: true }));
    for (const domain of ["Runtime", "Log", "Page", "DOM"]) await send(`${domain}.enable`, {}, sessionId);
  };
  const held = async () => {
    if (ws.readyState !== WebSocket.OPEN || !sessionId) await attach();
  };
  await attach();
  await send("Target.activateTarget", { targetId });
  return {
    browser: version.Browser,
    async call(method, params) {
      await held();
      return send(method, params, sessionId);
    },
    async away() {
      await held();
      await send("Target.detachFromTarget", { sessionId });
      sessionId = undefined;
    },
    async back() {
      await attach();
    },
    async close(site) {
      await held();
      // Leave the app first: deleting a database it has open would make it report errors.
      await send("Page.navigate", { url: "about:blank" }, sessionId);
      await sleep(1000);
      if (site) await send("Storage.clearDataForOrigin", { origin: site, storageTypes: "all" }, sessionId);
      await send("Target.closeTarget", { targetId });
      ws.close();
      adb("forward", "--remove", `tcp:${port}`);
    },
  };
}

// ---------- small steps ----------
const sha = (file) =>
  new Promise((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(file).on("data", (d) => h.update(d)).on("end", () => resolve(h.digest("hex"))).on("error", reject);
  });
const need = (ok, what) => {
  if (!ok) throw new Error(what);
};
const shows = async (p, texts, ms = 30_000) => {
  for (const text of texts) need(await p.gets(text, ms), `${p.nick} never got “${text}”`);
};
/** The texts are on screen, each below the one before it (the last copy: the list shows previews too). */
const inOrder = async (p, texts) => {
  await shows(p, texts);
  const body = await p.body();
  const at = texts.map((t) => body.lastIndexOf(t));
  need(at.every((v, i) => i === 0 || v > at[i - 1]), `${p.nick} has them out of order`);
};
/** On a phone's narrow screen a chat covers the list; go back to it first. */
const toList = async (p) => {
  if (await p.ev(`!!(${BTN("Back to conversations")})`)) await p.press("Back to conversations");
};
const chatWith = async (p, nick) => {
  await toList(p);
  await directChat(p, nick);
};
const group = async (p) => {
  await toList(p);
  await openGroup(p, "Pilot group");
};
const warningGone = (p) => p.until(`!document.body.innerText.includes("Can't reach the room server")`, "the server warning went away", 90_000);
/** Gives the chat's file field a mark, so the file goes into that one and no other. */
const markAttach = (p, mark) => p.ev(`document.querySelector('[aria-label="Attach file"]').parentElement.querySelector("input[type=file]").setAttribute("data-e2e", "${mark}")`);

// ---------- the run ----------
const results = [];
await run("pilot-android", async () => {
  mkdirSync(OUT, { recursive: true });
  const info = {
    model: shell("getprop ro.product.model"),
    android: shell("getprop ro.build.version.release"),
  };
  const work = mkdtempSync(path.join(tmpdir(), "lanchat-pilot-"));
  let tab;
  let phone;
  let site;
  try {
    const [server, laptop] = await roomWith(ROOM, ["Server", "Laptop"]);

    await unlock();
    chromeToFront();
    await sleep(2000);
    site = `https://${computerAddress()}:${new URL(origin()).port}`;
    tab = await phoneTab();
    info.chrome = tab.browser;
    const opened = await tab.call("Page.navigate", { url: `${site}/` });
    if (opened.errorText) {
      throw new Error(
        /CERT/.test(opened.errorText)
          ? `the phone does not trust this server's certificate (${opened.errorText}). Install certs/ca.pem on it (docs/USER_GUIDE.md, section 1) and run again.`
          : `the phone cannot open ${site}: ${opened.errorText}. Is this computer's firewall letting it in?`,
      );
    }
    phone = await personOn("Phone", tab.call);
    await phone.until(`!!document.getElementById("nick")`, "join screen on the phone", 30_000);
    await phone.set("nick", "Phone");

    /** A mark that a reload would wipe: the pilot passes only if a device comes back without one. */
    const mark = () => phone.ev(`window.__pilotMark = 1`);
    const notReloaded = async () => need(await phone.ev(`window.__pilotMark === 1`), "the page on the phone was reloaded");
    const away = async (leave, meanwhile, ms, comeBack) => {
      await mark();
      await tab.away();
      await leave();
      try {
        const started = Date.now();
        await meanwhile();
        await sleep(Math.max(0, ms - (Date.now() - started)));
      } finally {
        // Whatever happened, the phone is brought back for the next step.
        await comeBack();
        await tab.back();
      }
      await notReloaded();
    };

    const step = async (number, name, fn) => {
      const started = Date.now();
      let note = "";
      let ok = true;
      try {
        note = (await fn()) ?? "";
      } catch (error) {
        ok = false;
        note = String(error.message ?? error).split("\n")[0];
        await phone.shot(`fail-step-${number}`).catch(() => {});
      }
      results.push({ number, name, ok, note, seconds: Math.round((Date.now() - started) / 1000) });
      check(`step ${number}, ${name}${note ? ` (${note})` : ""}`, ok);
    };

    await step(1, "every device joins", async () => {
      await joinRoom(phone, ROOM);
      for (const p of [server, laptop, phone]) {
        await toList(p);
        await p.press("People");
        await p.has("2 of 2 connected", 30_000);
      }
      return "the phone typed the code; scanning the QR code is not covered";
    });

    await step(2, "five messages each way, with code", async () => {
      await chatWith(phone, "Laptop");
      await chatWith(laptop, "Phone");
      const fromLaptop = [1, 2, 3, 4].map((n) => `laptop message ${n}`);
      const fromPhone = [1, 2, 3, 4, 5].map((n) => `phone message ${n}`);
      for (const text of fromLaptop) await laptop.say(text);
      await laptop.say("```\nfunction add(a, b) {\n  return a + b;\n}\n```");
      for (const text of fromPhone) await phone.say(text);
      await inOrder(phone, [...fromLaptop, "function add"]);
      await inOrder(laptop, fromPhone);
      need(await phone.ev(`!!(${BTN("Copy")})`), "the code on the phone has no Copy button");
    });

    await step(3, "phone locked, two messages wait for it", async () => {
      const texts = ["sent while locked, A", "sent while locked, B"];
      await away(
        async () => shell("input keyevent KEYCODE_SLEEP"),
        async () => {
          for (const text of texts) await laptop.say(text);
        },
        AWAY,
        unlock,
      );
      const woke = Date.now();
      await shows(phone, texts);
      return `both there ${Math.round((Date.now() - woke) / 1000)} s after unlocking`;
    });

    await step(4, "a group of everyone", async () => {
      await toList(server);
      await createGroup(server, "Pilot group", { expect: "2 of 2 connected" });
      const texts = ["group hello from server", "group hello from laptop", "group hello from phone"];
      for (const [i, p] of [server, laptop, phone].entries()) {
        await group(p);
        await p.say(texts[i]);
      }
      for (const p of [server, laptop, phone]) await shows(p, texts);
    });

    await step(5, "phone on its home screen", async () => {
      const texts = ["while the phone is away 1", "while the phone is away 2", "while the phone is away 3"];
      await group(server);
      await group(laptop);
      await group(phone);
      await away(
        async () => shell("input keyevent KEYCODE_HOME"),
        async () => {
          await server.say(texts[0]);
          await laptop.say(texts[1]);
          await server.say(texts[2]);
        },
        AWAY,
        async () => chromeToFront(),
      );
      await shows(phone, texts);
    });

    await step(6, "photo from the phone after a slow choice", async () => {
      await chatWith(phone, "Laptop");
      await chatWith(laptop, "Phone");
      await markAttach(phone, "photo");
      await mark();
      const before = focusedWindow();
      await tab.call("Runtime.evaluate", { expression: `document.querySelector('[data-e2e="photo"]').click()`, userGesture: true });
      await sleep(2000);
      const opened = focusedWindow() !== before;
      await tab.away();
      await sleep(PICKER);
      if (opened) shell("input keyevent KEYCODE_BACK");
      await sleep(1000);
      chromeToFront();
      await tab.back();
      await notReloaded();
      // The chooser was real; the picture itself is made here, since a script cannot pick from the phone.
      await phone.ev(`(async () => {
        const c = document.createElement("canvas");
        c.width = 1600; c.height = 1200;
        const g = c.getContext("2d");
        for (let y = 0; y < 1200; y += 8) for (let x = 0; x < 1600; x += 8) { g.fillStyle = "hsl(" + ((x * 7 + y * 13) % 360) + " 70% 50%)"; g.fillRect(x, y, 8, 8); }
        const blob = await new Promise((r) => c.toBlob(r, "image/png"));
        const dt = new DataTransfer();
        dt.items.add(new File([blob], "pilot-photo.png", { type: "image/png" }));
        const input = document.querySelector('[data-e2e="photo"]');
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
      await laptop.has("Accept", 30_000);
      await laptop.press("Accept");
      await laptop.until(`[...document.images].some((i) => i.src.startsWith("blob:") && i.naturalWidth > 0)`, "the photo opens on the laptop", 60_000);
      need(opened, "the phone's file chooser did not open, so the slow choice was not tried");
      return `chooser open for ${PICKER / 1000} s; the picture was put in by the script`;
    });

    await step(7, "a large file and a group file", async () => {
      const big = path.join(work, "big.bin");
      const fd = openSync(big, "w");
      const chunk = Buffer.alloc(5_000_000);
      for (let n = 0; n < BIG; n += chunk.length) writeSync(fd, randomFillSync(chunk));
      closeSync(fd);
      const downloads = path.join(work, "downloads");
      mkdirSync(downloads);
      await server.call("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
      await chatWith(laptop, "Server");
      await chatWith(server, "Laptop");
      await markAttach(laptop, "big");
      const started = Date.now();
      await laptop.file('input[data-e2e="big"]', big);
      await server.has("Accept", 60_000);
      await server.press("Accept");
      await server.until(`/big\\.bin[\\s\\S]{0,200}complete/.test(document.body.innerText)`, "the large file is complete", 600_000);
      const took = Math.round((Date.now() - started) / 1000);
      await server.press("Save");
      const saved = path.join(downloads, "big.bin");
      for (let i = 0; i < 600 && !(existsSync(saved) && statSync(saved).size === BIG); i++) await sleep(500);
      need(existsSync(saved) && (await sha(saved)) === (await sha(big)), "the saved file differs from the one sent");

      await group(laptop);
      await group(server);
      await group(phone);
      await markAttach(laptop, "small");
      await laptop.file('input[data-e2e="small"]', fixture("notes.txt", "Notes for the group.\n"));
      for (const p of [server, phone]) {
        await p.has("notes.txt", 30_000);
        if (await p.can("Accept")) await p.press("Accept");
        await p.until(`/notes\\.txt[\\s\\S]{0,300}(Save|Open)/.test(document.body.innerText)`, "the group file arrived", 30_000);
      }
      return `${BIG / 1_000_000} MB in ${took} s, saved byte for byte`;
    });

    await step(8, "phone's Wi-Fi off and on", async () => {
      const texts = ["while the Wi-Fi is off 1", "while the Wi-Fi is off 2"];
      await group(server);
      await group(laptop);
      await group(phone);
      await away(
        async () => wifi(false),
        async () => {
          await server.say(texts[0]);
          await laptop.say(texts[1]);
        },
        DOWN,
        async () => wifi(true),
      );
      const on = Date.now();
      await shows(phone, texts, 90_000);
      await warningGone(phone);
      return `caught up ${Math.round((Date.now() - on) / 1000)} s after Wi-Fi came back`;
    });

    await step(9, "server stopped and started", async () => {
      await chatWith(phone, "Laptop");
      await chatWith(laptop, "Phone");
      await mark();
      await stopServer();
      try {
        await sleep(3000);
        await laptop.say("server is down, from laptop");
        await phone.say("server is down, from phone");
        await shows(phone, ["server is down, from laptop"]);
        await shows(laptop, ["server is down, from phone"]);
        await sleep(DOWN);
      } finally {
        await startServer();
      }
      const back = Date.now();
      for (const p of [server, laptop, phone]) await warningGone(p);
      await notReloaded();
      return `messages moved while it was down; warnings gone ${Math.round((Date.now() - back) / 1000)} s after`;
    });

    await step(10, "laptop returns through Recent rooms", async () => {
      // Closing a tab forgets sessionStorage and keeps the rest; this is that.
      await laptop.ev(`sessionStorage.clear()`);
      await laptop.goto("about:blank");
      await sleep(1000);
      await laptop.goto(`${origin()}/`);
      await laptop.has("Recent rooms", 20_000);
      await laptop.ev(`[...document.querySelectorAll("button")].find((b) => b.offsetParent && b.textContent.includes(${JSON.stringify(ROOM)})).click()`);
      await sleep(1500);
      if (await laptop.ev(`!!document.getElementById("code")`)) await laptop.press("Join room");
      const rejoined = Date.now();
      await toList(laptop);
      await laptop.press("People");
      await laptop.has("2 of 2 connected", 30_000);
      const linked = Math.round((Date.now() - rejoined) / 1000);
      await group(laptop);
      await shows(laptop, ["while the phone is away 3"]);
      await chatWith(laptop, "Phone");
      await shows(laptop, ["server is down, from phone"]);
      return `connected to both again after ${linked} s`;
    });

    // What step "What to send back" asks for.
    for (const p of [server, laptop, phone]) {
      try {
        await toList(p);
        await p.press("Settings");
        await p.has("Save diagnostics");
        await p.ev(`(() => { window.__saved = []; const real = URL.createObjectURL.bind(URL); URL.createObjectURL = (blob) => { blob.text().then((t) => window.__saved.push(t)); return real(blob); }; })()`);
        // The page's own download link is not followed, so nothing is left in the phone's Downloads.
        await p.ev(`HTMLAnchorElement.prototype.click = function () {}`);
        await p.ev(`[...document.querySelectorAll("button")].find((b) => b.offsetParent && b.textContent.includes("Save diagnostics")).click()`);
        await p.until(`window.__saved.length >= 1`, "the diagnostics file");
        writeFileSync(path.join(OUT, `diagnostics-${p.nick.toLowerCase()}.json`), await p.ev(`window.__saved[0]`));
      } catch (error) {
        check(`diagnostics from ${p.nick} (${error.message.split("\n")[0]})`, false);
      }
    }
    report(info);
  } finally {
    if (wifiOff) wifi(true);
    await tab?.close(site).catch((error) => console.log(`the tab on the phone was not closed: ${error.message}`));
    rmSync(work, { recursive: true, force: true });
  }
});

function report(info) {
  const version = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
  const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const lines = [
    `# Android pilot run${QUICK ? " (QUICK: shortened waits, not a pilot result)" : ""}`,
    "",
    `LAN Chat ${version} (${commit}), ${new Date().toISOString()}. Phone: ${info.model}, Android ${info.android}, ${info.chrome}.`,
    "Server and Laptop: headless Chrome on the computer running the server.",
    "",
    "| # | Step | Result | Seconds | Note |",
    "| --- | --- | --- | --- | --- |",
    ...results.map((r) => `| ${r.number} | ${r.name} | ${r.ok ? "pass" : "**fail**"} | ${r.seconds} | ${r.note.replace(/\|/g, "/")} |`),
    "",
    ...(drops ? [`The USB link to the phone dropped ${drops} time(s) and was made again.`, ""] : []),
    "Not covered: scanning the QR code, a second computer, an iPhone, installing the certificate, and",
    "picking a real photo from the phone.",
    "",
  ];
  writeFileSync(path.join(OUT, "results.md"), lines.join("\n"));
  console.log(`\nResults and diagnostics files: ${OUT}`);
}
