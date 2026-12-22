// Reply with a quote: the quoted line travels in the message, keeps the draft, and is not nested.
import { run, check, roomWith, directChat, sleep } from "../lib.mjs";

await run("reply", async () => {
  const [ana, ben] = await roomWith("RPY234", ["Ana", "Ben"]);
  await directChat(ana, "Ben");
  await ana.say("Lunch at one?");
  await directChat(ben, "Ana");
  await ben.has("Lunch at one?");
  await ben.press("Reply");
  await ben.say("yes please");
  const quoted = (who) => who.ev(`[...document.querySelectorAll("[data-mid] .rich blockquote")].map((q) => q.textContent).join("|")`);
  await ana.has("yes please");
  check("the quote arrives with its writer's name", (await quoted(ana)) === "↩ Ana: Lunch at one?");
  check("the answer is outside the quote", await ana.ev(`[...document.querySelectorAll("[data-mid] .rich")].at(-1).lastChild.textContent.trim() === "yes please"`));
  await ana.ev(`[...document.querySelectorAll('[aria-label="Reply"]')].at(-1).click()`);
  await sleep(300);
  await ana.say("booked");
  await ben.has("booked");
  check("replying to a reply quotes only the reply", (await quoted(ben)).endsWith("|↩ Ben: yes please"));
  await ana.ev(`(() => { document.querySelector('[aria-label="Message"]').focus(); document.execCommand("insertText", false, "see you"); })()`);
  await ana.ev(`[...document.querySelectorAll('[aria-label="Reply"]')].at(0).click()`);
  await sleep(400);
  await ana.ev(`document.execCommand("insertText", false, " there")`);
  await sleep(400);
  check("replying keeps what was typed, with the cursor after it", await ana.ev(`(() => { const box = document.querySelector('[aria-label="Message"]'); return box.querySelector("blockquote")?.textContent === "↩ Ana: Lunch at one?" && box.lastElementChild.textContent === "see you there"; })()`));

  await ana.view(390, 760);
  check("the reply button fits a phone", await ana.ev(`document.documentElement.scrollWidth <= 390`));
});
