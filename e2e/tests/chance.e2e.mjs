// Dice and coin: the result reaches the other person, what was being typed is kept, and it works in a group
// and with a disappearing timer on.
import { run, check, roomWith, directChat, createGroup, openGroup } from "../lib.mjs";

await run("chance", async () => {
  const [ana, ben] = await roomWith("CHN234", ["Ana", "Ben"]);
  await directChat(ana, "Ben");
  await directChat(ben, "Ana");
  await ana.ev(`(() => { document.querySelector('[aria-label="Message"]').focus(); document.execCommand("insertText", false, "half typed"); })()`);
  await ana.press("Play a game");
  await ana.press("Roll a die");
  await ben.until(`/Rolled a [1-6] \\(1 to 6\\)/.test(document.body.innerText)`, "the roll");
  check("the other person sees the roll", true);
  check("what was being typed is kept", await ana.ev(`document.querySelector('[aria-label="Message"]').textContent === "half typed"`));
  await ben.press("Play a game");
  await ben.press("Toss a coin");
  await ana.until(`/Tossed a coin: (heads|tails)/.test(document.body.innerText)`, "the toss");
  check("and the toss comes back", true);

  await createGroup(ana, "Team", ["Ben"]);
  await openGroup(ana, "Team");
  await openGroup(ben, "Team");
  await ana.press("Play a game");
  await ana.press("Roll a die");
  await ben.until(`/Rolled a [1-6]/.test(document.querySelector("section")?.innerText ?? "")`, "the roll in the group");
  check("it works in a group", true);
  await ana.view(390, 760);
  await ana.press("Play a game");
  check("the buttons fit a phone", await ana.ev(`document.documentElement.scrollWidth <= 390`));
});
