// A poll in a group of three: two vote, one changes a vote, one is away and sees the same result on
// coming back, and the maker closes it.
import { run, check, roomWith, createGroup, openGroup, sleep, origin } from "../lib.mjs";

/** The count shown beside a choice. */
const votes = (choice) =>
  `[...document.querySelectorAll('[aria-label="Poll"] li button')].find((b) => b.textContent.includes(${JSON.stringify(choice)}))?.querySelector(".tabular-nums")?.textContent.trim()`;
const choose = async (person, choice) => {
  await person.ev(`[...document.querySelectorAll('[aria-label="Poll"] li button')].find((b) => b.textContent.includes(${JSON.stringify(choice)})).click()`);
  await sleep(500);
};

await run("poll", async () => {
  const [ana, ben, cal] = await roomWith("POL234", ["Ana", "Ben", "Cal"]);
  await ana.press("People");
  await ana.has("2 of 2 connected");
  await createGroup(ana, "Lunch");
  await openGroup(ben, "Lunch");
  await openGroup(cal, "Lunch");

  // Cal is away while the poll is made and answered.
  await cal.goto("about:blank");
  await sleep(2000);

  await ana.press("Start a poll");
  const fill = (label, value) => ana.setByLabel(label, value);
  await fill("Question", "Lunch at?");
  await fill("Choice 1", "Twelve");
  await fill("Choice 2", "One");
  await ana.ev(`document.querySelector('[aria-label="Choice 2"]').focus()`);
  await ben.say("while you type");
  await ana.has("while you type");
  check("a message arriving does not close the poll being written", await ana.ev(`document.querySelector('[aria-label="Choice 2"]')?.value === "One"`));
  check("and does not take the cursor away", await ana.ev(`document.activeElement?.getAttribute("aria-label") === "Choice 2"`));
  await ana.press("Send poll");
  await ben.has("Lunch at?");
  await choose(ana, "Twelve");
  await choose(ben, "Twelve");
  await ana.until(`${votes("Twelve")} === "2"`, "two votes");
  await choose(ben, "One");
  await ana.until(`${votes("One")} === "1" && ${votes("Twelve")} === "1"`, "the changed vote");
  check("a changed vote moves, and is counted once", true);
  check("votes are not lines in the chat", !/Voted:/.test(await ana.body()));

  await cal.goto(`${origin()}/`);
  await cal.has("Invite with QR code", 40000);
  await openGroup(cal, "Lunch");
  await cal.until(`${votes("One")} === "1" && ${votes("Twelve")} === "1"`, "the late member's tally", 40000);
  check("someone who was away sees the same result", true);

  await ana.press("Close poll");
  await ben.has("closed", 20000);
  check("a closed poll takes no more votes", await ben.ev(`[...document.querySelectorAll('[aria-label="Poll"] li button')].every((b) => b.disabled)`));
});
