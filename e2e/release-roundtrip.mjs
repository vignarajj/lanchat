// Check one origin with two builds, the same room folder and three persistent browser profiles.
import { check, choosePin, createGroup, directChat, openGroup, ROOT, roomWith, run, setServerRoot, startServer, stopServer } from "./lib.mjs";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

if (!process.env.E2E_OLD_ROOT) throw new Error("Set E2E_OLD_ROOT to a built checkout of the preceding release");
const previous = resolve(process.env.E2E_OLD_ROOT);
const candidate = process.env.E2E_CANDIDATE_ROOT ? resolve(process.env.E2E_CANDIDATE_ROOT) : ROOT;
if (previous === candidate) throw new Error("The previous checkout must be separate");
process.env.LINK_PREVIEWS = "off";
const protocolOf = (root) => {
  const source = resolve(root, "server/src/protocol.ts");
  return existsSync(source) ? /PROTOCOL_VERSION = (\d+)/.exec(readFileSync(source, "utf8"))?.[1] : undefined;
};
setServerRoot(previous);
await run("release-roundtrip", async () => {
  const people = await roomWith("UPG234", ["Ana", "Ben", "Cal"]);
  const [ana, ben, cal] = people;
  async function switchBuild(root, env = {}) {
    await stopServer();
    setServerRoot(root);
    await startServer({ env });
    for (const p of people) await p.reload();
    for (const p of people) {
      await p.until(`!!document.getElementById("pin-again") || document.body.innerText.includes("Invite with QR code")`, "back after the switch", 40000);
      // The first join under a release with the rejoin PIN chooses one.
      if (await p.ev(`!!document.getElementById("pin-again")`)) await choosePin(p);
    }
    for (const p of people) await p.has("Invite with QR code", 40000);
    await directChat(ana, "Ben");
    await directChat(ben, "Ana");
  }

  await directChat(ana, "Ben");
  await directChat(ben, "Ana");
  await ana.say("Before update");
  await ben.has("Before update");
  await ana.press("Pin chat");
  await ana.until(`!!document.querySelector('[aria-label="Pinned"]')`, "pinned conversation");
  await createGroup(ana, "Field crew");
  for (const p of people) await openGroup(p, "Field crew");
  await cal.say("Group before update");
  await ana.has("Group before update");
  await ben.has("Group before update");

  await switchBuild(candidate);
  check("upgrade preserves direct history and pin", (await ana.body()).includes("Before update") && await ana.can("Unpin chat"));
  await ben.say("After update");
  await ana.has("After update");
  for (const p of people) await openGroup(p, "Field crew");
  check("upgrade preserves group history", (await cal.body()).includes("Group before update"));
  await ben.say("Group after update");
  await ana.has("Group after update");
  await cal.has("Group after update");

  // Across a protocol change the upgraded app cannot join the older server, so there is nothing to revert to.
  if (protocolOf(previous) !== protocolOf(candidate)) {
    console.log("  [observed] the signaling protocol changed: no server-only rollback to check");
    return;
  }

  // IndexedDB v8 is a one-way migration. Revert the signaling service only,
  // keeping the upgraded browser bundle on the original origin.
  await switchBuild(previous, { STATIC_DIR: resolve(candidate, "app/dist") });
  for (const p of [ana, ben]) {
    const chat = await p.body();
    check(p.nick + " retains both direct messages after rollback", chat.includes("Before update") && chat.includes("After update"));
  }
  for (const p of people) {
    await openGroup(p, "Field crew");
    const chat = await p.body();
    check(p.nick + " retains both group messages after rollback", chat.includes("Group before update") && chat.includes("Group after update"));
  }
  await ana.say("Back online after rollback");
  await ben.has("Back online after rollback");
  await cal.has("Back online after rollback");
});
