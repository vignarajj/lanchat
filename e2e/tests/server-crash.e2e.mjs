// The server is killed hard three times, each time coming back after about 5 seconds (what the
// service does: scripts/service.sh). People keep chatting through it and nobody rejoins by hand.
import { run, check, roomWith, directChat, sleep, startServer, killServer } from "../lib.mjs";

const banner = async (p) => (await p.body()).split("\n").filter((l) => /reach the room|Reconnecting|Lost connection/i.test(l)).join(" / ");

await run("server-crash", async () => {
  const [ana, ben, cal] = await roomWith("CRS234", ["Ana", "Ben", "Cal"]);
  await ana.press("People");
  await ana.has("2 of 2 connected");
  await directChat(ben, "Cal");
  await directChat(cal, "Ben");
  await ben.say("before any crash");
  check("a message before", await cal.gets("before any crash"));

  for (const n of [1, 2, 3]) {
    await killServer();
    await ben.say(`during crash ${n}`);
    check(`crash ${n}: a message goes through while the server is dead`, await cal.gets(`during crash ${n}`));
    await sleep(5000);
    await startServer();
    await ben.until(`!/reach the room|Reconnecting|Lost connection/i.test((document.body?.innerText ?? ""))`, `banner gone after crash ${n}`, 60000);
    await cal.say(`after crash ${n}`);
    check(`crash ${n}: back, and messages flow the other way`, await ben.gets(`after crash ${n}`));
    check(`crash ${n}: nobody is shown offline`, !(await ben.body()).includes("is offline") && (await banner(ben)) === "");
  }
  await ana.press("People");
  check("the admin still sees everyone connected after three crashes", await ana.gets("2 of 2 connected", 30000));
});
