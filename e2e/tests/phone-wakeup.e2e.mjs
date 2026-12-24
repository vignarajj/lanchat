// A phone in the background (its file picker included) loses the server while its direct links still
// work, and on the way back is woken by more than one thing at once. It must stay in the room.
import { run, check, roomWith, directChat, setPageInit, sleep } from "../lib.mjs";

// Lets the test cut a page off from the server: open connections close, new ones go nowhere.
const SWITCH = `(() => {
  const Real = WebSocket;
  const live = new Set();
  window.__server = { cut: false, joins: 0, takeovers: 0, drop() { this.cut = true; for (const s of live) s.close(); }, back() { this.cut = false; } };
  window.WebSocket = class extends Real {
    constructor(url) { super(window.__server.cut ? "wss://localhost:1" : url); live.add(this); this.addEventListener("close", () => live.delete(this));
      this.addEventListener("message", (e) => {
        const { type } = JSON.parse(e.data);
        if (type === "session-taken") window.__server.takeovers++;
        if (type === "joined") window.__server.joins++;
      }); }
  };
})()`;

await run("phone-wakeup", async () => {
  setPageInit(SWITCH);
  const [ana, ben] = await roomWith("WAKE23", ["Ana", "Ben"]);
  await directChat(ben, "Ana");
  await directChat(ana, "Ben");

  for (let cycle = 1; cycle <= 3; cycle++) {
    const joins = await ben.ev("window.__server.joins");
    await ben.ev("window.__server.drop()");
    await sleep(3000);
    await ana.say(`you there ${cycle}?`);
    check(`direct message during outage ${cycle}`, await ben.gets(`you there ${cycle}?`));

    // Trigger competing wake events. A surviving data channel alone cannot prove a rejoin.
    const started = Date.now();
    await ben.ev(`(() => {
      window.__server.back();
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("online"));
      document.dispatchEvent(new Event("visibilitychange"));
    })()`);
    await ben.until(`window.__server.joins > ${joins}`, "server confirms rejoin", 15_000);
    const elapsed = Date.now() - started;
    check(`rejoin ${cycle} took ${elapsed} ms`, elapsed <= 15_000);
    await ben.say(`back after ${cycle}`);
    check(`reply after outage ${cycle}`, await ana.gets(`back after ${cycle}`));
    check("exactly one new join and no session takeover", await ben.ev(
      `window.__server.joins === ${joins + 1} && window.__server.takeovers === 0`
    ));
  }
  const body = await ben.body();
  check("and he is back in the room", !/another tab or on another device|reach the room server/.test(body));
});
