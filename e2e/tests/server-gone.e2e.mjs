// With the server gone for good, a direct chat and a group between people already linked both go on,
// and a group goes on when its creator leaves the network.
import { run, check, roomWith, directChat, createGroup, openGroup, sleep, stopServer } from "../lib.mjs";

await run("server-gone", async () => {
  const [ana, ben, cal] = await roomWith("OFF234", ["Ana", "Ben", "Cal"]);
  await ana.press("People");
  await ana.has("2 of 2 connected");
  await createGroup(ana, "Crew");
  await openGroup(ben, "Crew");
  await openGroup(cal, "Crew");
  await ben.say("before: group");
  check("a group message before", await cal.gets("before: group"));
  await directChat(ben, "Cal");
  await directChat(cal, "Ben");
  await ben.say("before: direct");
  check("a direct message before", await cal.gets("before: direct"));

  await stopServer();
  await sleep(4000);
  await ben.say("direct, server gone");
  check("a direct message with the server gone", await cal.gets("direct, server gone"));
  await openGroup(cal, "Crew");
  await openGroup(ben, "Crew");
  await cal.say("group, server gone");
  check("a group message with the server gone", await ben.gets("group, server gone"));

  // The creator drops off the network.
  await ana.goto("about:blank");
  await sleep(4000);
  await ben.say("creator gone");
  check("the group goes on without its creator", await cal.gets("creator gone"));
});
