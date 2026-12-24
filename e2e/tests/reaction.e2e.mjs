// Reactions: shown to both, changed and taken back, no preview or unread, kept after a reload, and in a group.
import { run, check, roomWith, directChat, createGroup, openGroup, sleep } from "../lib.mjs";

await run("reaction", async () => {
  const [ana, ben] = await roomWith("RCT234", ["Ana", "Ben"]);
  await directChat(ana, "Ben");
  await directChat(ben, "Ana");
  await ana.press("Disappearing messages");
  await ana.press("5 minutes");
  await ben.has("set disappearing messages to 5 minutes");
  await ana.say("Temporary note");
  await ben.has("Temporary note");
  await ana.press("Disappearing messages");
  await ana.ev('document.querySelector("[role=menuitemradio]").click()');
  await ben.has("turned off disappearing messages");
  for (const peer of [ana, ben]) {
    check("timer off still protects earlier timed messages", await peer.ev(`
      !!document.querySelector('[aria-label="Disappearing message"]') &&
      !document.querySelector('[aria-label="React"], [aria-label="Reply"], [aria-label="Save to notes"]')`));
  }
  await ana.say("Pizza tonight?");
  await ben.has("Pizza tonight?");
  const chips = (who) => who.ev(`[...document.querySelectorAll("button.reaction")].map((b) => b.getAttribute("aria-label")).join("|")`);
  const react = async (who, emoji) => {
    await who.press("React");
    await who.press(`React ${emoji}`);
    await sleep(600);
  };

  await react(ben, "👍");
  check("the writer sees the reaction", (await chips(ana)) === "👍 Ben");
  check("the one who reacted sees it as theirs", (await chips(ben)) === "👍 You");
  check("no line of words is added to the chat", await ana.ev(`!document.body.innerText.includes("Reacted")`));
  await react(ben, "❤️");
  check("a new choice replaces the old one", (await chips(ana)) === "❤️ Ben");
  await react(ana, "❤️");
  check("two people are counted", (await chips(ben)) === "❤️ Ana, You" || (await chips(ben)) === "❤️ You, Ana");
  await ben.ev(`document.querySelector("button.reaction").click()`);
  await sleep(600);
  check("pressing your own takes it back", (await chips(ana)) === "❤️ You");

  await ana.reload();
  await ana.has("Invite with QR code", 40000);
  await directChat(ana, "Ben");
  await ana.has("Pizza tonight?");
  check("reactions are kept after a reload", (await chips(ana)) === "❤️ You");
  await ana.view(390, 760);
  await ana.press("React");
  check("the row of emoji fits a phone", await ana.ev(`document.documentElement.scrollWidth <= 390`));
  await ana.shot("reaction-phone");
  await ana.view(1280, 800);

  await createGroup(ana, "Team", ["Ben"]);
  await openGroup(ana, "Team");
  await openGroup(ben, "Team");
  await ana.say("Ship it?");
  await ben.has("Ship it?");
  await react(ben, "🎉");
  check("reactions work in a group", (await chips(ana)) === "🎉 Ben");
});
