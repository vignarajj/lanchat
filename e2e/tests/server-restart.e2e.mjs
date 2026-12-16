// The room server stops for a while and comes back; people keep chatting, nobody rejoins by hand.
import { run, check, roomWith, directChat, sleep, startServer, stopServer } from "../lib.mjs";

const banner = async (p) => (await p.body()).split("\n").filter((l) => /reach the room|Reconnecting|Lost connection/i.test(l)).join(" / ");

await run("server-restart", async () => {
  const [ana, ben, cal] = await roomWith("RST234", ["Ana", "Ben", "Cal"]);
  await ana.press("People");
  await ana.has("2 of 2 connected");
  await directChat(ben, "Cal");
  await directChat(cal, "Ben");
  await ben.say("one");
  check("a message before", await cal.gets("one"));

  await stopServer();
  await sleep(3000);
  check("the banner says people can keep chatting", /keep chatting/i.test(await banner(ben)));
  await sleep(35000);
  check("still trying after 38 s, with no Retry button", !(await ben.can("Retry")) && /Reconnecting/i.test(await banner(ben)));
  await ben.say("while down");
  check("a message while the server is down", await cal.gets("while down"));
  check("nobody is shown offline while the server is down", !(await ben.body()).includes("is offline"));

  await startServer();
  await ben.until(`!/reach the room|Reconnecting|Lost connection/i.test((document.body?.innerText ?? ""))`, "banner gone", 40000);
  check("the banner goes once the server is back", (await banner(ben)) === "");
  await cal.say("after back");
  check("messages flow again with nobody rejoining", await ben.gets("after back"));
  check("nobody is shown offline", !(await ben.body()).includes("is offline"));
});
