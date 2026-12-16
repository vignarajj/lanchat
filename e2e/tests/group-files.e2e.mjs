// A file to a group of four: two accept, one declines, and bytes reach only the accepters. Then a group
// picture and description are set from the dialog and seen by someone else.
import { run, check, roomWith, createGroup, openGroup, fixture, png, sleep } from "../lib.mjs";

await run("group-files", async () => {
  const [ana, ben, cal, dan] = await roomWith("FIL234", ["Ana", "Ben", "Cal", "Dan"]);
  await ana.press("People");
  await ana.has("3 of 3 connected");
  await createGroup(ana, "Swap crew");
  for (const p of [ben, cal, dan]) await openGroup(p, "Swap crew");

  // The attach button's own file input, not the one used for sending to one person.
  await ana.ev(`(() => { const a = document.querySelector('[aria-label="Attach file"]'); const i = a.closest("div, form").querySelector("input[type=file]") ?? [...document.querySelectorAll("input[type=file]")].pop(); i.setAttribute("data-e2e", "group-file"); })()`);
  await ana.file('input[data-e2e="group-file"]', fixture("notes.txt", "Notes for the group, 29 B.\n"));
  const offered = await Promise.all([ben, cal, dan].map((p) => p.gets("notes.txt")));
  check("all three are offered the file", offered.every(Boolean));
  await ben.press("Accept");
  await cal.press("Accept");
  await dan.press("Decline");
  const saved = (p) => p.until(`/notes\\.txt[\\s\\S]{0,300}(Save|Open)/.test((document.body?.innerText ?? ""))`, "file received", 15000).then(() => true, () => false);
  check("both accepters receive the file", (await saved(ben)) && (await saved(cal)));
  check("the decliner does not", !/notes\.txt[\s\S]{0,300}(Save\b|Open\b)/.test(await dan.body()));
  check("the sender sees how many received it", await ana.gets("received by 2 of 3"));

  // Group picture and description from Ben.
  await ben.ev(`document.querySelector('[aria-label^="Group info"]').click()`);
  await ben.until(`!!document.querySelector('input[aria-label="Group picture"]')`, "group info dialog");
  await ben.file('input[aria-label="Group picture"]', fixture("picture.png", png()));
  await sleep(1200);
  await ben.set("group-info-about", "Weekly file swaps");
  await ben.ev(`[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === "Save").click()`);
  await sleep(1500);
  check("the dialog closes after saving", !(await ben.body()).includes("Anyone in the group can change these"));
  check("someone else sees the new picture", await cal.until(`[...document.querySelectorAll("img")].some((i) => i.src.startsWith("data:image") && /Swap/.test(i.closest("div")?.parentElement?.textContent ?? ""))`, "picture", 12000).then(() => true, () => false));
});
