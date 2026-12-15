// A group keeps working while the server is down and after it returns; a member leaves and the rest go on.
import { run, check, roomWith, createGroup, openGroup, sleep, startServer, stopServer } from "../lib.mjs";

await run("group-restart-leave", async () => {
  const [ana, ben, cal, dan] = await roomWith("RLV234", ["Ana", "Ben", "Cal", "Dan"]);
  await ana.press("People");
  await ana.has("3 of 3 connected");
  await createGroup(ana, "Swap crew");
  for (const p of [ben, cal, dan]) await openGroup(p, "Swap crew");
  await ben.say("before");
  check("a message before the server stops", await cal.gets("before"));

  await stopServer();
  await sleep(3000);
  await ben.say("while the server is down");
  check("the group chats with the server down", (await cal.gets("while the server is down")) && (await dan.gets("while the server is down")));
  await startServer();
  await sleep(6000);
  await cal.say("server is back");
  check("the group chats after the server returns", (await ben.gets("server is back")) && (await dan.gets("server is back")));

  // Dan leaves by removing the chat.
  await dan.ev(`document.querySelector('[aria-label="Clear chat history"]').click()`);
  await dan.press("Leave group");
  await sleep(2000);
  check("the one who left no longer has the group", !(await dan.body()).includes("while the server is down"));
  check("the others are told", (await ben.gets("Dan left")) || (await ben.gets("left the group")));
  await ana.say("after Dan left");
  check("the group still works for the rest", (await cal.gets("after Dan left")) && (await ben.gets("after Dan left")));
  check("the one who left gets nothing more", !(await dan.body()).includes("after Dan left"));
});
