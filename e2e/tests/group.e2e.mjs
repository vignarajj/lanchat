// A group of three: no size wording, messages, the creator goes away and the group carries on, and
// the creator comes back and gets what was missed.
import { run, check, roomWith, createGroup, openGroup, sleep, origin } from "../lib.mjs";

await run("group", async () => {
  const [ana, ben, cal] = await roomWith("GRP234", ["Ana", "Ben", "Cal"]);
  await ana.press("People");
  await ana.has("2 of 2 connected");
  await ana.press("New group");
  check("the picker has no 2–4 wording", !/2\s*[–-]\s*4/.test(await ana.body()));
  await ana.set("group-name", "Crew");
  await ana.ev(`document.querySelectorAll("input[type=checkbox]").forEach((c) => c.click())`);
  await ana.press("Create group");
  await sleep(1500);
  await openGroup(ben, "Crew");
  await openGroup(cal, "Crew");
  await ben.say("one");
  check("a group message arrives", await cal.gets("one"));
  check("the header counts people", await cal.gets("3 people"));

  // The person who made the group goes away.
  await ana.goto("about:blank");
  await sleep(4000);
  await ben.say("Ana is gone");
  check("the group carries on without its creator", await cal.gets("Ana is gone"));
  await cal.say("still here");
  check("and in both directions", await ben.gets("still here"));

  // Ben speaks once more and then leaves too. Only Cal now holds his last words.
  await ben.say("last words from Ben");
  check("Cal gets Ben's last words", await cal.gets("last words from Ben"));
  await ben.goto("about:blank");
  await sleep(3000);

  // Ana comes back. Ben is gone, so what he said can reach her only through Cal.
  await ana.goto(`${origin()}/`);
  await ana.has("Invite with QR code", 40000);
  await ana.press("People");
  await ana.until(`/Cal\\s+Connected/.test((document.body?.innerText ?? ""))`, "linked to Cal", 40000);
  await openGroup(ana, "Crew");
  check("the creator gets what Cal said", await ana.gets("still here", 30000));
  check("and what Ben said before he left, passed on by Cal", await ana.gets("last words from Ben", 30000));
});
