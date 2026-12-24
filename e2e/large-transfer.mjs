// Two isolated desktop profiles. Exercise the browser's private file store,
// then compare the actual download to the generated source on disk.
import { createHash, randomFillSync } from "node:crypto";
import { appendFileSync, createReadStream, existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { check, directChat, fixture, roomWith, run, setServerRoot, sleep } from "./lib.mjs";

if (process.env.SOAK_ROOT) setServerRoot(path.resolve(process.env.SOAK_ROOT));
const bytes = 500_000_000;

async function digest(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

await run("large-transfer", async () => {
  const [sender, receiver] = await roomWith("BIG234", ["Ana", "Ben"]);
  await directChat(sender, "Ben");
  await directChat(receiver, "Ana");
  const source = fixture("reliability.bin", "");
  const chunk = Buffer.alloc(5_000_000);
  for (let offset = 0; offset < bytes; offset += chunk.length) appendFileSync(source, randomFillSync(chunk));
  const downloads = path.join(path.dirname(source), "downloads");
  mkdirSync(downloads);
  await receiver.call("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
  await sender.ev(`document.querySelector('[aria-label="Attach file"]').previousElementSibling.dataset.e2e = "transfer"`);
  await sender.file('input[data-e2e="transfer"]', source);
  await receiver.has("reliability.bin", 60_000);
  await receiver.press("Accept");
  await receiver.has("complete", 600_000);
  await receiver.press("Save");
  const saved = path.join(downloads, path.basename(source));
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline && (!existsSync(saved) || statSync(saved).size !== bytes)) await sleep(500);
  if (!existsSync(saved) || statSync(saved).size !== bytes) throw new Error("500 MB download incomplete");
  check("500 MB download matches the source SHA-256", await digest(saved) === await digest(source));
});
