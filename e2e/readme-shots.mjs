// Screens for the README: made-up people and messages on a throwaway server, current build.
//   pnpm --filter @lanchat/app build && node e2e/readme-shots.mjs
// The pictures land in e2e-output/readme-shots/. Run e2e/workspace.mjs for the
// main workspace, custom appearance and compact phone captures.
import * as lib from "./lib.mjs";

const { sleep } = lib;

await lib.run("readme-shots", async () => {
  const [ana, ben, cleo] = await lib.roomWith("TEAM42", ["Ana Lee", "Ben Wu", "Cleo Park"]);

  // The start screen on a phone, before joining.
  const dana = await lib.open("Dana", 390, 800, "light");
  await dana.set("code", "TEAM42");
  await dana.shot("join-phone");
  await dana.ev(`document.querySelector("[data-certificate-help] summary").click()`);
  await dana.ev(`document.querySelector("[data-certificate-help]").scrollIntoView({ block: "start" })`);
  await sleep(400);
  await dana.shot("join-phone-certificate");

  // A name that is already someone's here, from another browser: the PIN prompt.
  const second = await lib.open("Ana Lee", 390, 800, "light");
  await lib.joinRoom(second, "TEAM42");
  await second.has("This name is taken here");
  await second.ev(`document.activeElement?.blur()`);
  await second.shot("join-phone-pin");

  // People: everyone linked.
  for (const p of [ana, ben, cleo]) await p.view(1280, 800, "light");
  await ana.press("People");
  await ana.has("2 of 2 connected", 30000);
  await sleep(600);
  await ana.shot("people-desktop");

  // A direct chat with a code block.
  await lib.directChat(ana, "Ben Wu");
  await lib.directChat(ben, "Ana Lee");
  await ana.say("Can you look at this before the stand-up?");
  await ben.has("Can you look at this");
  await ben.say("Sure. Which function?");
  await ana.say("```js\nfunction total(items) {\n  return items.reduce((sum, item) => sum + item.price, 0);\n}\n```");
  await ben.has("Copy");
  await ben.say("Looks right to me. Send it to the group too.");
  await ana.has("Looks right to me");
  await sleep(6000); // let "typing…" go
  await ana.shot("chat-desktop");
  await ana.ev("document.querySelector('.code-bar button[data-code=save]').click()");
  await ana.has("Saved to notes");
  await ana.press("Pin chat");
  await ana.press("Notes");
  await ana.has("function total");
  await ana.press("New note");
  await ana.setByLabel("Note title", "Workshop checklist");
  await ana.setByLabel("Note", "Bring the trail map and two water bottles.\n\nPrint a copy of the route for everyone.\nCheck the weather before we head out.");
  await ana.until(`document.querySelector('[aria-label="Note title"]')?.parentElement.querySelector('[role="status"]')?.textContent === "Saved"`, "local note saved");
  await ana.ev(`document.querySelector('[aria-label="Dismiss"]')?.click()`);
  await sleep(400);
  await ana.shot("notes-desktop");

  // A group of three, in the dark, then the same group on a phone.
  for (const p of [ana, ben, cleo]) await p.view(1280, 800, "dark");
  await lib.createGroup(ana, "Weekend hike", { expect: "2 of 2 connected" });
  for (const p of [ana, ben, cleo]) await lib.openGroup(p, "Weekend hike");
  await ana.say("Meet at the trailhead at 8. Bring boots and water.");
  await ben.has("trailhead at 8");
  await ben.say("I can bring the map.");
  await cleo.has("I can bring the map");
  await cleo.say("And snacks. See you there.");
  await ana.has("And snacks");
  await sleep(6000);
  await ana.shot("group-desktop-dark");

  await cleo.view(390, 800, "dark");
  await sleep(1500);
  await cleo.shot("group-phone-dark");

  await ana.press("Start a poll");
  await ana.setByLabel("Question", "Which route should we take?");
  await ana.setByLabel("Choice 1", "Lakeside trail");
  await ana.setByLabel("Choice 2", "Hilltop loop");
  await ana.press("Send poll");
  for (const p of [ana, ben]) {
    await p.has("Lakeside trail");
    await p.ev(`[...document.querySelectorAll('[aria-label="Poll"] li button')].find(b => b.textContent.includes("Lakeside trail")).click()`);
  }
  await cleo.until(`document.querySelector('[aria-label="Poll"] li button .tabular-nums')?.textContent.trim() === "2"`, "two votes");
  await cleo.shot("poll-phone");
  await ana.shot("poll-desktop");

  // The app lock: its setting on a computer, and what a locked phone shows.
  const PASS = "synthetic demo passphrase";
  await ben.view(1100, 800, "light");
  await ben.press("Settings");
  await ben.ev(`document.querySelector('[aria-labelledby="lock-label"]').click()`);
  await ben.until(`document.querySelectorAll('[aria-modal="true"] input[type="password"]').length === 2`, "the passphrase form");
  await ben.ev(`document.querySelectorAll('[aria-modal="true"] input[type="password"]').forEach((i) => { i.value = ${JSON.stringify(PASS)}; i.dispatchEvent(new Event("input", { bubbles: true })); })`);
  await ben.press("Turn on");
  await ben.has("Lock when not used", 20000);
  await ben.ev(`document.getElementById("lock-label").scrollIntoView({ block: "center" })`);
  await sleep(400);
  await ben.shot("app-lock-desktop");
  await ben.view(390, 800, "light");
  await ben.press("Lock now");
  await ben.until(`!!document.getElementById("unlock-passphrase")`, "the locked screen");
  await sleep(400);
  await ben.shot("app-lock-phone");

  // The admin's screen: where people join, and the rooms. Ana set the server up, so her tab is signed in.
  await ana.view(1100, 900, "light");
  await ana.goto(`${lib.origin()}/admin`);
  // Navigation can return before the new document has a body. The address
  // panel appears only once the signed-in admin's room data has loaded.
  await ana.until(`!!document.querySelector('[aria-label="Where people join"]')`, "the admin address panel");
  // The browser-may-clear-chats notice a test browser always gets after a few opens sits behind the dialog.
  await ana.ev(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Not now")?.click()`);
  // The test server's own address and port are replaced by an example one for the picture.
  await ana.ev(`document.querySelectorAll('[aria-label="Where people join"] li .font-mono').forEach((row, i) => { row.textContent = "https://192.168.1." + (20 + i) + ":8443"; })`);
  await sleep(600);
  await ana.shot("admin-desktop");
  lib.check("the pictures were taken", true);
});
