// When the browser will not promise to keep the chats, the person is told, with a way to keep a copy;
// when it does promise, they are not bothered.
import { run, check, roomWith, open, joinRoom, setPageInit, sleep } from "../lib.mjs";

const KEY = "lanchat.storage-persistence";
const browser = (answer) => `
  if (!localStorage.getItem("${KEY}")) localStorage.setItem("${KEY}", JSON.stringify({ opens: 4, dismissedAt: 0 }));
  navigator.storage.persisted = async () => ${answer};
  navigator.storage.persist = async () => ${answer};`;

await run("storage-notice", async () => {
  setPageInit(browser(false));
  const [ana] = await roomWith("STO234", ["Ana"]);
  check("the notice appears when the browser has not agreed", await ana.gets("may clear your chats", 20000));
  check("it has an Export button", await ana.can("Export all chats"));
  await ana.call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(500);
  const box = await ana.ev(`(() => { const t = [...document.querySelectorAll('[role="status"] span')].find((e) => e.textContent.startsWith("This browser may clear")); return { text: t.clientWidth, banner: t.parentElement.clientHeight }; })()`);
  check(`on a phone it stays readable (text ${box.text} px wide, notice ${box.banner} px tall)`, box.text >= 200 && box.banner <= 180);
  await ana.call("Emulation.clearDeviceMetricsOverride");
  await ana.press("Not now");
  await sleep(300);
  check("Not now closes it", !(await ana.body()).includes("may clear your chats"));
  check("and remembers when", Number(JSON.parse(await ana.ev(`localStorage.getItem("${KEY}")`)).dismissedAt) > 0);
  await ana.press("Settings");
  check("Settings still says so, in plain words", await ana.gets("has not promised to keep your chats"));

  // A browser that agrees: nothing shown.
  setPageInit(browser(true));
  const ben = await open("Ben");
  await joinRoom(ben, "STO234");
  await sleep(3000);
  check("no notice when the browser has agreed", !(await ben.body()).includes("may clear your chats"));
  await ben.press("Settings");
  check("Settings says it has agreed", await ben.gets("has agreed to keep your chats"));
});
