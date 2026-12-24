// Someone whose direct links cannot open is told what to try, and so are the others, without a reload.
import { run, check, open, setUpAdmin, addRoom, joinRoom, setPageInit, sleep } from "../lib.mjs";

// Cara's browser may use no direct path, like one that is kept off the local network.
const BLOCKED = `window.RTCPeerConnection = class extends RTCPeerConnection {
  constructor(config) { super(window.allowDirectLinks ? config : { ...config, iceTransportPolicy: "relay" }); }
};`;

await run("link-help", async () => {
  const ana = await open("Ana");
  await setUpAdmin(ana);
  await addRoom(ana, "Test room", "LNK234");
  await ana.press("Close");
  const ben = await open("Ben");
  setPageInit(BLOCKED);
  const cara = await open("Cara");
  setPageInit("");
  for (const p of [ana, ben, cara]) await joinRoom(p, "LNK234");
  for (const p of [ana, cara]) await p.press("People");
  const shows = (p, text) => p.ev(`document.body.innerText.includes(${JSON.stringify(text)})`);
  await sleep(3000);
  check("nothing is said while a link is still new", !(await shows(cara, "Quit the browser completely")));
  await sleep(22000);
  check("the blocked person is told it is most likely their device", await shows(cara, "No direct link from this device is opening"));
  check("another person is told who cannot be reached", await shows(ana, "Cannot connect to Cara"));
  check("and that it is most likely that side", await shows(ana, "most likely on their side"));
  check("the row says so too", await shows(ana, "Cannot connect yet, still trying"));
  await cara.goto("about:blank");
  await sleep(2000);
  check("the notice goes when that person leaves", !(await shows(ana, "Quit the browser completely")));

  setPageInit(BLOCKED);
  const dan = await open("Dan");
  setPageInit("");
  await joinRoom(dan, "LNK234");
  await dan.press("People");
  await dan.has("Retry connection", 30000);
  await dan.ev(`(() => {
    window.allowDirectLinks = true;
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("online"));
  })()`);
  await dan.has("2 of 2 connected", 20000);
  await ana.has("2 of 2 connected", 20000);
  check("network recovery restores both links without a reload", !(await shows(dan, "Retry connection")));
  check("the warning clears for the other side too", !(await shows(ana, "Cannot connect to Dan")));
});
