// What an iPhone run found: fields that made Safari zoom, a Send button that took the keyboard away, a
// landscape screen too narrow for the desktop layout, and messages counted as read while unseen.
import { BTN, check, directChat, roomWith, run, sleep } from "../lib.mjs";

await run("phone-layout", async () => {
  const [ana, ben] = await roomWith("PHONE2", ["Ana", "Ben"]);
  await ben.view(375, 812);
  await directChat(ben, "Ana");

  const small = () =>
    ben.ev(`[...document.querySelectorAll("input:not([type=file]):not([type=checkbox]), textarea, select, [contenteditable=true]")]
      .filter((e) => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 16)
      .map((e) => e.getAttribute("aria-label") || e.id || e.tagName)`);
  check("no text field in the chat is small enough to make iOS zoom", (await small()).length === 0);

  // A real tap moves focus to what was tapped, unless the button refuses it.
  await ben.type("typed on a phone");
  const at = await ben.ev(`(() => { const r = (${BTN("Send message")}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await ben.call("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...at });
  await ben.call("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...at });
  await sleep(500);
  check("the message was sent", await ana.gets("typed on a phone"));
  check("the keyboard stays: Send leaves the cursor in the message box", await ben.ev(`document.activeElement?.getAttribute("aria-label") === "Message"`));

  // Back on the list, a new message is unread until the chat is opened again.
  await ben.press("Back to conversations");
  await directChat(ana, "Ben");
  await ana.say("are you still there");
  check("a message arriving on the list shows as unread", await ben.gets("are you still there"));
  const badges = () => ben.ev(`[...document.querySelectorAll(".count")].filter((e) => e.offsetParent).map((e) => e.textContent.trim()).join(",")`);
  await sleep(500);
  check("its unread count is one", (await badges()).split(",").includes("1"));
  await ben.ev(`[...document.querySelectorAll("button")].find((b) => b.offsetParent && b.textContent.includes("are you still there")).click()`);
  await sleep(600);
  await ben.press("Back to conversations");
  check("opening the chat cleared it", (await badges()) === "");

  // A big phone on its side is wide enough for the sidebar, but not for list and chat side by side.
  await ben.view(850, 390);
  await ben.ev(`[...document.querySelectorAll("button")].find((b) => b.offsetParent && b.textContent.includes("are you still there")).click()`);
  await sleep(600);
  const width = await ben.ev(`document.querySelector('[aria-label="Message"]').getBoundingClientRect().width`);
  check("in landscape the chat has room to type", width > 320);
  check("and a way back to the list", await ben.can("Back to conversations"));
  await ben.shot("landscape");

  // The same phone with its keyboard up: about 100px of page.
  await ben.view(737, 96);
  await sleep(600);
  const fits = await ben.ev(`(() => { const box = (e) => e.getBoundingClientRect(); const all = [document.querySelector('[aria-label="Message"]'), ${BTN("Send message")}, ${BTN("Attach file")}]; document.querySelector('[aria-label="Message"]').focus(); scrollTo(0, 0); return all.every((e) => box(e).top >= 0 && box(e).bottom <= innerHeight + 1); })()`);
  check("with the keyboard up sideways, the field and Send are whole", fits);
  await ben.shot("landscape-keyboard");

  await ben.view(1280, 800);
  await sleep(400);
  check("on a wide screen the list is back beside the chat", await ben.ev(`!!document.querySelector('[aria-label="Search names and messages"]')?.offsetParent && !!document.querySelector('[aria-label="Message"]')?.offsetParent`));
});
