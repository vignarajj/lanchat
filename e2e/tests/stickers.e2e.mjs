// Every built-in sticker draws, a written note crosses to a phone-sized browser, and a sticker arrives.
import { run, check, roomWith, open, joinRoom, directChat, sleep } from "../lib.mjs";

async function pack(p, name) {
  await p.ev(`[...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent.trim() === ${JSON.stringify(name)}).click()`);
  await sleep(400);
  // Let the whole pack show at once, so every sticker is in the page.
  await p.ev(`(() => { let el = document.querySelector('[role="tabpanel"][aria-label="Stickers"]'); while (el && el !== document.body) { el.style.maxHeight = "none"; el.style.height = "auto"; el.style.overflow = "visible"; el = el.parentElement; } })()`);
  await sleep(200);
  return p.ev(`document.querySelectorAll('[aria-label^="Send sticker:"] svg').length`);
}

await run("stickers", async () => {
  const [ada, ben] = await roomWith("STIK23", ["Ada", "Ben"]);
  const cy = await open("Cy", 390, 844, "light");
  await joinRoom(cy, "STIK23");
  await sleep(1500);
  await directChat(ben, "Cy");
  await directChat(cy, "Ben");

  await ben.press("Emoji and stickers");
  await ben.press("Stickers");
  await ben.view(900, 1400, "dark");
  const faces = await pack(ben, "Faces");
  const notes = await pack(ben, "Notes");
  const work = await pack(ben, "Work");
  check(`all packs draw (${faces}, ${notes}, ${work})`, faces === 24 && notes === 24 && work === 12);
  await ben.view(1280, 800, "dark");

  await cy.press("Emoji and stickers");
  await cy.press("Stickers");
  await cy.ev(`[...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent.trim() === "Notes").click()`);
  await sleep(300);
  await cy.press("Write your own note");
  await cy.setByLabel("Your note", "Standup moved to half past ten");
  await cy.press("Blue");
  await cy.press("Send");
  check("a written note arrives on the other device", await ben.until(`!!document.querySelector('img[alt="Custom sticker"]')`, "note", 12000).then(() => true, () => false));

  await ben.ev(`[...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent.trim() === "Work").click()`);
  await sleep(300);
  await ben.press("Send sticker: Ship it");
  check("a work sticker arrives on the phone", await cy.until(`!!document.querySelector('[aria-label="Ship it"] svg')`, "sticker", 12000).then(() => true, () => false));
});
