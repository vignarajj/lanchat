// Screens for the README: made-up people and messages on a throwaway server, current build.
//   pnpm --filter @lanchat/app build && node e2e/readme-shots.mjs
// The pictures land in e2e-output/readme-shots/; copy the ones to change into docs/screenshots/:
//   join-phone, join-phone-certificate -> same names; people -> people-desktop; chat -> chat-desktop;
//   group -> group-desktop-dark; group-phone -> group-phone-dark; admin -> admin-desktop.
import * as lib from "./lib.mjs";

const { sleep } = lib;

await lib.run("readme-shots", async () => {
  const [ana, ben, cleo] = await lib.roomWith("TEAM42", ["Ana", "Ben", "Cleo"]);

  // The start screen on a phone, before joining.
  const dana = await lib.open("Dana", 390, 800, "light");
  await dana.set("code", "TEAM42");
  await dana.shot("join-phone");
  await dana.ev(`document.querySelector("[data-certificate-help] summary").click()`);
  await dana.ev(`document.querySelector("[data-certificate-help]").scrollIntoView({ block: "start" })`);
  await sleep(400);
  await dana.shot("join-phone-certificate");

  // People: everyone linked.
  for (const p of [ana, ben, cleo]) await p.view(1280, 800, "light");
  await ana.press("People");
  await ana.has("2 of 2 connected", 30000);
  await sleep(600);
  await ana.shot("people");

  // A direct chat with a code block.
  await lib.directChat(ana, "Ben");
  await lib.directChat(ben, "Ana");
  await ana.say("Can you look at this before the stand-up?");
  await ben.has("Can you look at this");
  await ben.say("Sure. Which function?");
  await ana.say("```js\nfunction total(items) {\n  return items.reduce((sum, item) => sum + item.price, 0);\n}\n```");
  await ben.has("Copy");
  await ben.say("Looks right to me. Send it to the group too.");
  await ana.has("Looks right to me");
  await sleep(6000); // let "typing…" go
  await ana.shot("chat");

  // A group of three, in the dark, then the same group on a phone.
  for (const p of [ana, ben, cleo]) await p.view(1280, 800, "dark");
  await lib.createGroup(ana, "Weekend hike", { expect: "2 of 2 connected" });
  for (const p of [ana, ben, cleo]) await lib.openGroup(p, "Weekend hike");
  await ana.say("Trail head at 8, boots and water.");
  await ben.has("Trail head at 8");
  await ben.say("I can bring the map.");
  await cleo.has("I can bring the map");
  await cleo.say("And snacks. See you there.");
  await ana.has("And snacks");
  await sleep(6000);
  await ana.shot("group");

  await cleo.view(390, 800, "dark");
  await sleep(1500);
  await cleo.shot("group-phone");

  // The admin's screen: where people join, and the rooms. Ana set the server up, so her tab is signed in.
  await ana.view(1100, 900, "light");
  await ana.goto(`${lib.origin()}/admin`);
  await ana.until(`document.body.innerText.includes("Where people join")`, "the admin screen");
  // The browser-may-clear-chats notice a test browser always gets after a few opens sits behind the dialog.
  await ana.ev(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Not now")?.click()`);
  // The test server's own address and port are replaced by an example one for the picture.
  await ana.ev(`(() => { const row = document.querySelector('[aria-label="Where people join"] li .font-mono'); if (row) row.textContent = "https://192.168.1.20:8443"; })()`);
  await sleep(600);
  await ana.shot("admin");
  lib.check("the pictures were taken", true);
});
