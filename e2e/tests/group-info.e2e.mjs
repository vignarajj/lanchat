// Group name and description change from the header, everyone sees it, and a long message crosses the group.
import { run, check, roomWith, createGroup, openGroup, sleep } from "../lib.mjs";

await run("group-info", async () => {
  const [ana, ben, cal] = await roomWith("INF234", ["Ana", "Ben", "Cal"]);
  await ana.press("People");
  await ana.has("2 of 2 connected");
  await createGroup(ana, "Crew");
  for (const p of [ana, ben, cal]) await openGroup(p, "Crew");

  await ana.ev(`document.querySelector('[aria-label^="Group info"]').click()`);
  check("the group info dialog opens", await ana.gets("Group info"));
  await ana.set("group-info-name", "Crew Two");
  await ana.set("group-info-about", "Plans for the weekend");
  await ana.ev(`[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === "Save").click()`);
  check("Ben sees the new name", await ben.gets("Crew Two"));
  check("Ben is told what changed", await ben.gets("Ana renamed the group to “Crew Two”"));
  check("Ana sees her own change", await ana.gets("You renamed the group"));
  await cal.ev(`document.querySelector('[aria-label^="Group info"]').click()`);
  await sleep(400);
  check("Cal sees the description", (await cal.ev(`document.getElementById("group-info-about").value`)) === "Plans for the weekend");

  await cal.ev(`[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === "Cancel").click()`);
  await ben.insert(Array.from({ length: 2500 }, (_, i) => `line ${i} of a very long message`).join("\n"));
  await ben.press("Send message");
  check("a long message arrives whole in the group", await cal.gets("line 2499 of a very long message", 20000));
});
