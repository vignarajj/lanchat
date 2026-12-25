// An upgrade, then a rollback, on real stored data: three browsers keep their chats while the server and
// app underneath them change from an older release to this one and back.
//
//   git worktree add --detach /tmp/lanchat-old <old release commit>
//   (cd /tmp/lanchat-old && pnpm install --offline && pnpm --filter @lanchat/app build)
//   pnpm --filter @lanchat/app build
//   E2E_OLD_ROOT=/tmp/lanchat-old node e2e/rehearsal-upgrade.mjs
//
// It prints what each side shows (this is a rehearsal, not a pass/fail gate: a rollback is allowed to lose
// features, but not to lose the person's own messages). The checks cover what the runbook promises.
import { run, check, choosePin, roomWith, directChat, createGroup, openGroup, origin, sleep, startServer, stopServer, setServerRoot, ROOT } from "./lib.mjs";

const OLD = process.env.E2E_OLD_ROOT;
if (!OLD) {
  console.error("Set E2E_OLD_ROOT to a built checkout of the older release (see the top of this file).");
  process.exit(2);
}

const attach = (p, name, bytes) =>
  p.ev(`(() => { const input = document.querySelector('[aria-label="Attach file"]').previousElementSibling; const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(${bytes})], ${JSON.stringify(name)}, { type: "application/octet-stream" })); input.files = dt.files; input.dispatchEvent(new Event("change", { bubbles: true })); })()`);

const lines = (text, pattern) => text.split("\n").map((l) => l.trim()).filter((l) => pattern.test(l)).slice(0, 8).join(" | ");
const note = (label, text) => console.log(`  [observed] ${label}: ${text || "(nothing)"}`);
const bodyWords = async (p) => (await p.body()).replace(/\s+/g, " ");

setServerRoot(OLD);
await run("upgrade-rehearsal", async () => {
  // ---- 1. Under the OLD release ----
  const [ana, ben, cal] = await roomWith("UPG234", ["Ana", "Ben", "Cal"]);
  await ana.press("People");
  await ana.has("2 of 2 connected");
  await directChat(ana, "Ben");
  await directChat(ben, "Ana");
  await ana.say("old direct hello");
  check("old: a direct message arrives", await ben.gets("old direct hello"));
  await ben.say("old direct reply");
  check("old: and the reply", await ana.gets("old direct reply"));
  await attach(ana, "old-file.bin", 4096);
  check("old: a file is offered", await ben.gets("old-file.bin"));
  await ben.press("Accept");
  check("old: and received", await ben.until(`/old-file\\.bin[\\s\\S]{0,300}(Save|Open)/.test(document.body.innerText)`, "old file", 15000).then(() => true, () => false));
  await createGroup(ana, "Old crew");
  for (const p of [ben, cal]) await openGroup(p, "Old crew");
  await ben.say("old group hello");
  check("old: a group message arrives", await cal.gets("old group hello"));
  await sleep(1500);

  // ---- 2. UPGRADE: this release, same address, same data folder, same browsers ----
  await stopServer();
  setServerRoot(ROOT);
  await startServer();
  for (const p of [ana, ben, cal]) await p.reload();
  await sleep(6000);
  // The first join under a release with the rejoin PIN chooses one.
  for (const p of [ana, ben, cal]) if (await p.ev(`!!document.getElementById("pin-again")`)) await choosePin(p);
  for (const p of [ana, ben, cal]) await p.until(`!!document.querySelector('nav, [aria-label="Primary"]') || document.body.innerText.includes("Chats")`, "app after upgrade", 30000);

  await ana.press("Chats");
  const upgraded = await bodyWords(ana);
  check("upgrade: the direct chat is still listed", upgraded.includes("Ben"));
  check("upgrade: the old group is still listed", upgraded.includes("Old crew"));
  await ana.ev(`[...document.querySelectorAll("button")].find((b) => b.offsetParent && /^B?Ben\\d/.test(b.textContent.replace(/\\s+/g, ""))).click()`);
  await sleep(800);
  const chat = await bodyWords(ana);
  check("upgrade: old direct messages are readable", chat.includes("old direct hello") && chat.includes("old direct reply"));
  check("upgrade: the old file's record is still there", chat.includes("old-file.bin"));
  await openGroup(ana, "Old crew");
  check("upgrade: the old group's history is readable", (await bodyWords(ana)).includes("old group hello"));

  // New things under this release.
  await ana.press("People");
  await ana.has("2 of 2 connected", 40000);
  await createGroup(ana, "New crew");
  for (const p of [ben, cal]) await openGroup(p, "New crew");
  await ben.say("new group hello");
  check("upgrade: a new group works", await cal.gets("new group hello", 20000));
  // Something only this release has: a group description. The older release must live with the extra field.
  await ben.ev(`document.querySelector('[aria-label^="Group info"]').click()`);
  await ben.until(`!!document.querySelector('[role=dialog] textarea, [role=dialog] input[aria-label="Group description"]') || !!document.querySelector('[role=dialog]')`, "group info", 10000);
  await ben.set("group-info-about", "Friday swaps");
  await ben.ev(`[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === "Save").click()`);
  await sleep(1500);
  await cal.ev(`document.querySelector('[aria-label^="Group info"]').click()`);
  await cal.until(`!!document.getElementById("group-info-about")`, "group info", 10000);
  check("upgrade: a group description can be set", (await cal.ev(`document.getElementById("group-info-about").value`)) === "Friday swaps");
  await cal.press("Cancel");
  await openGroup(ben, "Old crew");
  await ben.say("old group, after upgrade");
  check("upgrade: the old group still carries messages", await cal.gets("old group, after upgrade", 20000) || (await openGroup(cal, "Old crew"), await cal.gets("old group, after upgrade", 20000)));
  // The creator goes away: groups made by the old release now run without a host.
  await ana.goto("about:blank");
  await sleep(3000);
  await openGroup(ben, "Old crew");
  await ben.say("old group, creator away");
  await openGroup(cal, "Old crew");
  check("upgrade: an old group keeps working with its creator away (no host in this release)", await cal.gets("old group, creator away", 20000));
  // The creator comes back (a fresh page, same browser storage) and finds what she missed.
  await ana.goto(`${origin()}/`);
  await ana.has("Invite with QR code", 40000); // the tab remembers its room and rejoins by itself
  await ana.press("People");
  await ana.until(`/Ben\\s+Connected/.test(document.body.innerText)`, "linked to Ben", 40000);
  await openGroup(ana, "Old crew");
  check("upgrade: the creator comes back and gets what was said while she was away", await ana.gets("old group, creator away", 25000));

  // ---- 3. ROLLBACK: the old release again, same data, same browsers ----
  await stopServer();
  setServerRoot(OLD);
  await startServer();
  for (const p of [ana, ben, cal]) await p.reload();
  await sleep(7000);
  for (const p of [ana, ben, cal]) await p.shot("after-rollback");
  const back = [];
  for (const p of [ana, ben, cal]) back.push(await bodyWords(p));
  note("Ana, first screen", back[0].slice(0, 300));
  check("rollback: the app opens (storage is readable by the older release)", !/Local storage problem|Database upgrade blocked|could not open/i.test(back[0]));
  await ana.press("Chats").catch(() => {});
  await sleep(1000);
  const list = await bodyWords(ana);
  note("Ana's chat list after rollback", lines((await ana.body()), /Ben|crew|Crew|Group|hello|reply/));
  check("rollback: the direct chat is listed", list.includes("Ben"));
  check("rollback: the group made by the older release is listed", list.includes("Old crew"));
  check("rollback: the group made by this release is listed (shown as hosted by its maker)", list.includes("New crew"));
  await ana.ev(`[...document.querySelectorAll("button")].find((b) => b.offsetParent && /^B?Ben\\d/.test(b.textContent.replace(/\\s+/g, ""))).click()`).catch(() => {});
  await sleep(800);
  const direct = await bodyWords(ana);
  check("rollback: no message is lost from the direct chat", direct.includes("old direct hello") && direct.includes("old direct reply"));
  await openGroup(ana, "Old crew").catch(() => {});
  const og = await bodyWords(ana);
  check("rollback: nothing is lost from the old group, including what was said under this release",
    og.includes("old group hello") && og.includes("old group, after upgrade") && og.includes("old group, creator away"));
  note("Old crew after rollback", lines(await ana.body(), /old group|crew|unavailable|host/i));
  await openGroup(ana, "New crew").catch(() => {});
  const ng = await bodyWords(ana);
  check("rollback: the group made under this release keeps its messages", ng.includes("new group hello"));
  note("New crew after rollback", lines(await ana.body(), /new group|crew|unavailable|host|away/i));

  // The group carries on while its maker is here (old behaviour: the maker is the host).
  await ana.say("back on the old release");
  check("rollback: the new group works while its maker is present", await ben.gets("back on the old release", 25000) || (await openGroup(ben, "New crew"), await ben.gets("back on the old release", 20000)));

  // The older release needs the group's maker present (she is its host). With her away:
  await ana.goto("about:blank");
  await sleep(4000);
  await openGroup(ben, "New crew");
  await sleep(2000);
  const canSend = await ben.can("Send message");
  note("the older release, a group made by this one, its maker away: Ben can send?", String(canSend));
  check("rollback: with the maker away the older release marks the group unavailable instead of losing messages", !canSend);
  note("what Ben's screen says", lines(await ben.body(), /hosting|away|unavailable|offline|host/i));
});
