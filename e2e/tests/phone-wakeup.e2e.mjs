// A phone in the background (its file picker included) loses the server while its direct links still
// work, and on the way back is woken by more than one thing at once. It must stay in the room.
import { run, check, roomWith, directChat, setPageInit, sleep } from "../lib.mjs";

// Lets the test cut a page off from the server: open connections close, new ones go nowhere.
const SWITCH = `(() => {
  const Real = WebSocket;
  const live = new Set();
  window.__server = { cut: false, takeovers: 0, drop() { this.cut = true; for (const s of live) s.close(); }, back() { this.cut = false; } };
  window.WebSocket = class extends Real {
    constructor(url) { super(window.__server.cut ? "wss://localhost:1" : url); live.add(this); this.addEventListener("close", () => live.delete(this));
      this.addEventListener("message", (e) => { if (JSON.parse(e.data).type === "session-taken") window.__server.takeovers++; }); }
  };
})()`;

await run("phone-wakeup", async () => {
  setPageInit(SWITCH);
  const [ana, ben] = await roomWith("WAKE23", ["Ana", "Ben"]);
  await directChat(ben, "Ana");
  await directChat(ana, "Ben");

  await ben.ev(`window.__server.drop()`);
  await sleep(3000);
  await ana.say("you there?");
  check("the direct link carries on while the server cannot see him", await ben.gets("you there?"));

  // Back again: shown and online at the same moment, while a retry is already on its way.
  await ben.ev(`(async () => { window.__server.back(); window.dispatchEvent(new Event("online")); window.dispatchEvent(new Event("online")); document.dispatchEvent(new Event("visibilitychange")); })()`);
  await sleep(4000);
  check("the server never turns him away as a second tab", (await ben.ev(`window.__server.takeovers`)) === 0);
  const body = await ben.body();
  check("and he is back in the room", !/another tab or on another device|reach the room server/.test(body));
  await ben.say("back");
  check("messages still arrive", await ana.gets("back"));
});
