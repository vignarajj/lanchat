// "Save diagnostics": the file says how the connections stand, and holds no words, names, room code or address.
import { run, check, roomWith, directChat, createGroup, sleep, stopServer, startServer } from "../lib.mjs";

/** Keeps a copy of whatever the page is about to save. */
const catchDownloads = (p) =>
  p.ev(`(() => {
    window.__saved = [];
    const real = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => { blob.text().then((text) => window.__saved.push(text)); return real(blob); };
  })()`);

await run("diagnostics", async () => {
  const [ana, ben, cal] = await roomWith("DGN345", ["Anaximander", "Benvolio", "Calliope"]);
  await createGroup(ana, "Zanzibarplans", { expect: "2 of 2 connected" });
  await directChat(ben, "Calliope");
  await directChat(cal, "Benvolio");
  await ben.say("quetzal at the harbour");
  check("a message to report on", await cal.gets("quetzal at the harbour"));

  await stopServer();
  await sleep(2000);
  await startServer();
  await ben.until(`!/reach the room|Reconnecting|Lost connection/i.test((document.body?.innerText ?? ""))`, "banner gone", 40000);

  await ben.press("Settings");
  await ben.has("Save diagnostics");
  await catchDownloads(ben);
  await ben.ev(`[...document.querySelectorAll("button")].find((b) => b.offsetParent && b.textContent.includes("Save diagnostics")).click()`);
  await ben.until(`window.__saved.length === 1`, "a file was saved");
  const text = await ben.ev(`window.__saved[0]`);
  const report = JSON.parse(text);

  check("it names the app and the server versions", /^\d+\.\d+\.\d+$/.test(report.app.version) && report.server.version === report.app.version);
  check("it names the browser", /Chrome/.test(report.browser.userAgent));
  check("it lists two open links and their type", report.now.links.length === 2 && report.now.links.every((l) => l.state === "open" && l.localType));
  check("it counts the server going and coming back", report.counts["server:lost"] >= 1 && report.counts["server:back"] >= 1);
  check("it has the group and the chat as numbers", report.now.groupSizes.join() === "3" && report.now.directChats >= 1);
  const secrets = ["Anaximander", "Benvolio", "Calliope", "Zanzibar", "quetzal", "DGN345", "localhost", "127.0.0.1", "192.168."];
  const leaked = secrets.filter((word) => text.toLowerCase().includes(word.toLowerCase()));
  if (leaked.length) console.log("    found in the report:", leaked.join(", "));
  check("no names, words, room code or address in it", leaked.length === 0);
});
