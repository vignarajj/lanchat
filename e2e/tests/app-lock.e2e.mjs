// What someone who sits down at another person's browser can get at: nothing in storage is
// readable, the app lock keeps the chats shut, and an export opens only with its passphrase.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BTN, check, directChat, fixture, open, origin, png, roomWith, run, sleep } from "../lib.mjs";

const PASS = "four plain words here";
const typeInto = (p, label, value) =>
  p.ev(`(() => { const l = [...document.querySelectorAll('[aria-modal="true"] label')].find((e) => e.textContent.trim().startsWith(${JSON.stringify(label)})); const i = l.querySelector("input"); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
/** Every stored string and byte of both databases and the private disk, as text. */
const everything = (p) => p.ev(`(async () => {
  let out = "";
  const walk = async (v) => {
    if (typeof v === "string") out += v + "\\n";
    else if (v instanceof Blob) out += new TextDecoder("latin1").decode(await v.arrayBuffer()) + "\\n";
    else if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) out += new TextDecoder("latin1").decode(v) + "\\n";
    else if (v && typeof v === "object" && !(v instanceof CryptoKey)) for (const x of Object.values(v)) await walk(x);
  };
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise((ok, no) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    for (const s of db.objectStoreNames) await walk(await new Promise((ok) => { db.transaction(s).objectStore(s).getAll().onsuccess = (e) => ok(e.target.result); }));
    db.close();
  }
  return out;
})()`);
const unlockWith = async (p, value) => {
  await p.set("unlock-passphrase", value);
  await p.press("Unlock");
};

await run("app-lock", async () => {
  const [ana, ben] = await roomWith("LCK234", ["Ana", "Ben"]);
  await directChat(ana, "Ben");
  await ana.say("zebra message");
  await directChat(ben, "Ana");
  await ben.has("zebra message");

  // A text file and a picture, so both the viewer and the thumbnail read sealed bytes.
  await ana.ev(`document.querySelector('[aria-label="Attach file"]').closest("div, form").querySelector("input[type=file]").setAttribute("data-e2e", "attach")`);
  for (const file of [fixture("zebra-plan.txt", "zebra file body"), fixture("zebra.png", png())]) {
    await ana.file('input[data-e2e="attach"]', file);
    await ben.press("Accept");
    await ben.has(path.basename(file));
    await ben.until(`!!(${BTN("Save")})`, "the file arrived");
  }
  await ben.reload();
  await ben.has("zebra message", 30000);
  await ben.until(`(() => { const i = document.querySelector('[aria-label^="Open picture"] img'); return !!i && i.naturalWidth > 0; })()`, "the picture, read back from storage");
  await ben.press("Open");
  check("a stored file opens after a reload", await ben.gets("zebra file body"));
  await ben.press("Notes");
  await ben.press("New note");
  await ben.setByLabel("Note", "zebra note");
  await ben.has("Saved");
  check("no message, file name, file body or note is readable in storage", !(await everything(ben)).includes("zebra"));

  // A second tab, open since before there was a lock.
  const other = await ben.newTab();
  await other.goto(`${origin()}/`);
  await other.until(`!!document.getElementById("nick")`, "the second tab");
  await ben.call("Page.bringToFront");

  // Turn the lock on.
  await ben.press("Settings");
  await ben.ev(`document.querySelector('[aria-labelledby="lock-label"]').click()`);
  await ben.until(`document.activeElement?.type === "password"`, "the cursor in the passphrase field");
  await typeInto(ben, "Passphrase", "short");
  await ben.press("Turn on");
  check("a short passphrase is refused", await ben.gets("at least 10 characters"));
  await typeInto(ben, "Passphrase", PASS);
  await typeInto(ben, "Type it again", PASS);
  await ben.shot("set-passphrase");
  await ben.press("Turn on");
  await ben.until(`!!(${BTN("Lock now")})`, "the lock is on");
  await ben.shot("settings");

  // A file on its way (its bytes held back here, so it stays that way): locking asks first, and
  // the browser's own "Leave site?" question must not be able to call it off after that.
  await ben.ev(`(() => { const send = RTCDataChannel.prototype.send; RTCDataChannel.prototype.send = function (data) { if (typeof data === "string" && !data.includes("file-end")) send.call(this, data); }; })()`);
  await directChat(ben, "Ana");
  await ben.ev(`document.querySelector('[aria-label="Attach file"]').closest("div, form").querySelector("input[type=file]").setAttribute("data-e2e", "attach")`);
  await ben.file('input[data-e2e="attach"]', fixture("moving.txt", "still on its way"));
  await ana.has("moving.txt");
  await ana.press("Accept");
  await sleep(500);
  await ben.ev(`sessionStorage.setItem("lanchat.admin.v1", JSON.stringify({ server: location.origin, token: "left behind" }))`);
  await ben.press("Settings");
  await ben.press("Lock now");
  check("locking during a transfer asks first", await ben.gets("Lock and stop the transfer?"));
  await ben.ev(`[...document.querySelectorAll('[role="alertdialog"] button')].find((b) => b.textContent.trim() === "Lock now").click()`);
  await ben.has("is locked", 15000);
  check("the admin sign-in does not outlive the lock", await ben.ev(`sessionStorage.getItem("lanchat.admin.v1") === null`));
  await ben.until(`!!document.getElementById("unlock-passphrase")`, "the passphrase field");
  await ben.shot("locked");
  check("a tab that was open before the lock was turned on locks too", await other.gets("is locked"));
  check("a password manager is given a name to save it under, not left to guess", await ben.ev(`document.querySelector('form input[autocomplete="username"]')?.value === "App lock"`));
  const locked = await ben.ev("document.documentElement.outerHTML + document.title");
  check("the locked page holds no chat, room or person", !/zebra|LCK234|Ana/.test(locked));
  check("and there is no key in storage that opens the chats", await ben.ev(`new Promise((ok) => { indexedDB.open("lanchat").onsuccess = (e) => { const db = e.target.result; const all = db.transaction("keys").objectStore("keys").getAll(); all.onsuccess = () => { db.close(); ok(!all.result.some((r) => Object.values(r).some((v) => v instanceof CryptoKey || v?.privateKey))); }; }; })`));
  await ana.press("Chats");
  await ana.say("sent while locked");
  await unlockWith(ben, "not the passphrase");
  check("a wrong passphrase stays out", (await ben.gets("not right")) && !(await ben.body()).includes("zebra"));
  await ben.reload();
  check("a reload does not get past it", await ben.gets("is locked"));
  await unlockWith(ben, PASS);
  await ben.has("Invite with QR code", 30000);
  await ben.press("Chats");
  await ben.until(`document.body.innerText.includes("sent while locked")`, "what was sent meanwhile", 40000);
  check("the passphrase opens it, back in the room, with what was sent meanwhile", true);

  // Leaving the page and coming Back must not bring the open chats with it.
  await ben.goto(`${origin()}/health`);
  await ben.until(`document.body?.innerText.includes('"ok":true')`, "another page");
  await ben.ev("history.back()").catch(() => {});
  check("Back asks for the passphrase", await ben.gets("is locked", 15000));
  await unlockWith(ben, PASS);
  await ben.has("Invite with QR code", 30000);

  // Not used for a while: the clock is put forward instead of waiting.
  await ben.ev(`(() => { const now = Date.now; Date.now = () => now() + 16 * 60000; })()`);
  await ben.has("is locked", 20000);
  check("it locks by itself when not used", true);
  await unlockWith(ben, PASS);
  await ben.has("Invite with QR code", 30000);

  // Export with a passphrase, and bring it back in on a new browser.
  const downloads = mkdtempSync(path.join(tmpdir(), "lanchat-e2e-downloads-"));
  await ben.call("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
  await ben.press("Settings");
  await ben.press("Export all chats");
  await typeInto(ben, "Passphrase", PASS);
  await typeInto(ben, "Type it again", PASS);
  await ben.press("Save encrypted");
  let name;
  for (let i = 0; i < 100 && !name; i++) {
    await sleep(100);
    name = readdirSync(downloads).find((f) => f.endsWith(".json"));
  }
  if (!name) throw Error("The export was not saved");
  const exported = readFileSync(path.join(downloads, name), "utf8");
  check("the export is encrypted", exported.includes("lanchat-encrypted") && !exported.includes("zebra"));

  await ben.press("Leave room");
  await ben.ev(`[...document.querySelectorAll('[role="alertdialog"] button')].at(-1).click()`);
  const cat = await open("Cat");
  await cat.set("code", "LCK234");
  await cat.press("Join room");
  await cat.has("Invite with QR code");
  await cat.press("Settings");
  await cat.file('[aria-label="History file"]', path.join(downloads, name));
  await cat.has("encrypted export");
  await typeInto(cat, "Passphrase", "not the passphrase");
  await cat.ev(`document.querySelector('[aria-modal="true"] [type="submit"]').click()`);
  check("an import with the wrong passphrase is refused", await cat.gets("not right"));
  await typeInto(cat, "Passphrase", PASS);
  await cat.ev(`document.querySelector('[aria-modal="true"] [type="submit"]').click()`);
  check("and works with the right one", await cat.gets("Added 1 chat"));

  rmSync(downloads, { recursive: true, force: true });

  // Forgotten: the only way on is to erase.
  await ben.reload();
  await ben.has("is locked");
  await ben.press("Forgot it?");
  await ben.press("Erase chats");
  await ben.until(`!!document.getElementById("nick")`, "the join screen", 20000);
  check("erasing leaves an empty, unlocked browser", !(await everything(ben)).includes("zebra") && !(await ben.body()).includes("is locked"));
});
