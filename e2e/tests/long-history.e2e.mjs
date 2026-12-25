// A chat with a long history draws only its recent part; the rest comes as you scroll up, and search
// can still take you to any message.
import { run, check, roomWith, createGroup, openGroup, sleep } from "../lib.mjs";

const TOTAL = 1000;
const drawn = (p) => p.ev(`document.querySelectorAll("[data-mid]").length`);

await run("long-history", async () => {
  const [ana, ben] = await roomWith("HST234", ["Ana", "Ben"]);
  await createGroup(ana, "Long");
  await openGroup(ben, "Long");
  // A day-old history, written straight into Ana's browser.
  await ana.ev(`new Promise((done, fail) => {
    const open = indexedDB.open("lanchat");
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(["groups", "messages", "keys"], "readwrite");
      // Simulate a pending upgrade of legacy plaintext history on next open.
      tx.objectStore("keys").delete("sealed-8");
      const groups = tx.objectStore("groups").getAll();
      groups.onsuccess = () => {
        const id = groups.result.find((g) => g.name === "Long").id;
        const start = Date.now() - 86400000;
        for (let i = 0; i < ${TOTAL}; i++) {
          tx.objectStore("messages").put({ id: "seed-" + i, conversationId: id, direction: "out", senderId: "x", authorId: "x", seq: i, relaySeq: i, ts: start + i * 1000, text: "entry " + i + " marker" + i + "x", state: "delivered" });
        }
      };
      tx.oncomplete = () => { db.close(); done(true); };
      tx.onerror = () => fail(tx.error);
    };
  })`);
  await ana.reload();
  await sleep(1500);
  await ana.has("Invite with QR code", 60000);
  await openGroup(ana, "Long");
  await ana.has(`marker${TOTAL - 1}x`);
  const first = await drawn(ana);
  check(`only the recent part is drawn (${first} of ${TOTAL})`, first > 150 && first <= 210);
  check("there is a button for the earlier ones", await ana.can("Show earlier messages"));

  const scroller = `document.querySelector("[data-mid]").closest(".overflow-y-auto")`;
  // The button is at the top of what is drawn, so a person presses it from there.
  await ana.ev(`(() => { (${scroller}).scrollTop = 0; [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Show earlier messages").click(); })()`);
  await sleep(500);
  const second = await drawn(ana);
  check(`the button brings more (${second})`, second >= first + 150);

  // Scrolling to the top loads the rest, without losing the place.
  for (let i = 0; i < 8; i++) {
    await ana.ev(`(${scroller}).scrollTop = 0`);
    await sleep(300);
  }
  check("scrolling up reaches the very first message", (await ana.body()).includes("marker0x"));
  check("and the reader is not thrown to the top or the bottom", await ana.ev(`(() => { const s = ${scroller}; return s.scrollTop < s.scrollHeight - s.clientHeight - 80; })()`));

  // Search takes you to an old message that is not drawn.
  await ana.press("People");
  await ana.press("Groups");
  await openGroup(ana, "Long");
  await ana.press("Chats");
  await ana.setByLabel("Search names and messages", "marker37x");
  await ana.until(`[...document.querySelectorAll("button")].some((b) => b.offsetParent && b.textContent.includes("marker37x"))`, "search hit", 15000);
  await ana.ev(`[...document.querySelectorAll("button")].find((b) => b.offsetParent && b.textContent.includes("marker37x")).click()`);
  await sleep(800);
  const found = await ana.ev(`(() => { const e = document.querySelector('[data-mid="seed-37"]'); if (!e) return false; const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`);
  check("search shows the old message on screen", found);
  await ben.say("still arriving");
  check("a new message still arrives", await ana.gets("still arriving"));
});
