// Workspace navigation and preferences, on three isolated synthetic profiles.
import { check, createGroup, directChat, openGroup, roomWith, run, sleep } from "./lib.mjs";

async function capture(page, name) {
  await page.shot(name);
  // A collapsed JPEG preview allows review from the text job log as well as the full PNG artifact.
  if (process.env.WORKSPACE_PREVIEW === "1") {
    const { data } = await page.call("Page.captureScreenshot", { format: "jpeg", quality: 64 });
    console.log("::group::" + name + " screenshot (JPEG)");
    for (const part of data.match(/.{1,4000}/g)) console.log("preview-" + name + " " + part);
    console.log("::endgroup::");
  }
}

await run("workspace", async () => {
  const [ana, ben, cal] = await roomWith("LAB234", ["Ana Lee", "Ben Wu", "Cal Park"]);
  await ana.view(1366, 850, "light");
  await ana.press("People");
  await ana.has("2 of 2 connected", 40000);
  await directChat(ana, "Ben Wu");
  await ana.say("See you at the workshop.");
  await ana.press("Conversation details");
  check("contact details open", await ana.gets("Shared files"));
  await ana.press("Close");
  await ana.view(320, 568);
  await ana.press("Disappearing messages");
  check("timer menu fits a 320px screen", await ana.ev(`(() => {
    const r = document.querySelector('[role="menu"][aria-label="Disappearing messages"]').getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
  })()`));
  await ana.key("Escape");
  await ana.view(1366, 850, "light");
  await directChat(ana, "Cal Park");
  await ana.say("The brief is ready.");
  await ana.press("Pin chat");
  await createGroup(ana, "design-studio");
  for (const p of [ana, ben, cal]) await openGroup(p, "design-studio");
  await ben.say("Morning team! I updated the creative brief for the launch.");
  await ana.has("creative brief");
  await ana.press("React");
  await ana.press("React 👍");
  await ana.say("Thanks! The new direction looks strong. Can we check the mobile layout too?");
  await cal.say("I’ll check it on my phone this morning.");
  await ana.has("this morning");
  await ben.say("Great, I’ll bring the latest sketches to the workshop.");
  await ana.has("latest sketches");
  await ana.until('document.querySelectorAll(".timeline-entry").length === 4', "four chat messages");
  check("three sections and no duplicate pin", await ana.ev('document.querySelectorAll(".workspace-list .conversation-row").length === 3 && document.querySelectorAll(".workspace-list [aria-expanded]").length === 3'));
  check("messages share an alignment", await ana.ev('new Set([...document.querySelectorAll(".timeline-entry")].map(e => e.getBoundingClientRect().left)).size === 1'));
  await ana.type("Can we meet at 11?");
  await ana.until('!document.querySelector(".chat-head").innerText.includes("typing")', "typing indicator clears");
  await capture(ana, "desktop");
  await ana.press("Conversation details");
  await ana.has("Group info");
  check("group details dock right", await ana.ev('Math.abs(document.querySelector("[role=dialog]").getBoundingClientRect().right - innerWidth) < 2'));
  await ana.press("Cancel");
  await ana.press("Settings");
  await ana.has("Your workspace");
  await ana.press("Lagoon");
  await ana.setByLabel("Primary colour hex", "112233");
  check("dark hex choice updates the picker and uses white text", await ana.ev(`
    document.querySelector("#primary-colour").value === "#112233" &&
    getComputedStyle(document.querySelector('[aria-label="Appearance preview"] .bg-accent')).color === "rgb(255, 255, 255)"`));
  await ana.set("primary-colour", "#fdcc62");
  await ana.press("18 px");
  await ana.ev(`document.querySelectorAll("label").forEach(l => { if (l.textContent.includes("Compact spacing") || l.textContent.includes("message previews in the desktop")) l.querySelector("input").click() })`);
  await ana.ev('document.querySelector("#primary-colour").scrollIntoView({block:"center"})');
  await sleep(350);
  await capture(ana, "settings");
  await ana.reload();
  await ana.has("Invite with QR code", 40000);
  await ana.ev('window.dispatchEvent(new KeyboardEvent("keydown", {key:"k", ctrlKey:true, cancelable:true}))');
  await ana.until('document.activeElement?.id === "workspace-search"', "keyboard search");
  await ana.setByLabel("Search names and messages", "design-studio");
  await ana.until('!!document.querySelector(".conversation-row[title=design-studio]")', "search results");
  await ana.ev('document.querySelector(".conversation-row[title=design-studio]").click()');
  await ana.has("latest sketches");
  await ana.press("Clear search");
  check("custom colours and spacing survive reload", await ana.ev(`document.documentElement.dataset.density === "compact" &&
    getComputedStyle(document.querySelector(".message-copy")).fontSize === "18px" &&
    getComputedStyle(document.querySelector(".workspace-list")).backgroundColor === "rgb(16, 61, 70)" &&
    !document.querySelector(".workspace-list .row-preview").offsetParent`));
  check("theme changes preserve the unsent draft", await ana.ev(`document.querySelector('[aria-label="Message"]').textContent === "Can we meet at 11?"`));
  await ana.until('!document.querySelector(\'[aria-label="Send message"]\').disabled', "enabled send action");
  const sendColours = await ana.ev(`(() => {
    const css = getComputedStyle(document.querySelector('[aria-label="Send message"]'));
    return [css.backgroundColor, css.color];
  })()`);
  check(`custom primary and contrasting ink (${sendColours.join(", ")})`,
    sendColours[0] === "rgb(253, 204, 98)" && sendColours[1] === "rgb(0, 0, 0)");
  check("another person keeps their own settings", await ben.ev(`document.documentElement.dataset.density === "comfortable" &&
    getComputedStyle(document.documentElement).getPropertyValue("--primary").trim() === "#007c66"`));
  await ana.view(390, 844, "dark");
  check("phone opens a full-screen conversation", await ana.ev('!document.querySelector(".workspace-rail").offsetWidth && document.documentElement.scrollWidth <= innerWidth'));
  await capture(ana, "phone");
  await ana.press("Back to conversations");
  await ana.press("Settings");
  await ana.has("Your workspace");
  await ana.view(320, 640, "dark");
  check("settings fit a small phone", await ana.ev("document.documentElement.scrollWidth <= innerWidth && document.querySelector('main').scrollWidth <= innerWidth"));
  await ana.press("Reset workspace");
  check("reset restores the default density", await ana.ev('document.documentElement.dataset.density === "comfortable"'));
});
