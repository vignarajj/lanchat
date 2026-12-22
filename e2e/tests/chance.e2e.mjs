// Dice and coin: the result reaches the other person, what was being typed is kept, and it works in a group
// and on a narrow phone.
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
  for (const width of [320, 360, 375, 390]) {
    await ana.view(width, 760);
    await ana.press("More actions");
    const fit = await ana.ev(`["Attach file", "Send message", "More actions", "Play a game", "Start a poll"].every((name) => {
      const el = document.querySelector('button[aria-label="' + name + '"]');
      const box = el?.getBoundingClientRect();
      return box && box.width >= 40 && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight;
    })`);
    check("group controls fit at " + width + "px", fit);
    if (width !== 390) await ana.press("More actions");
  }
  await ana.press("Play a game");
  check("the buttons fit a phone", await ana.ev(`document.documentElement.scrollWidth <= 390`));
});
