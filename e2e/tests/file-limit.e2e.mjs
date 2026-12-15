// The admin's file size limit reaches people already in a room, for senders and recipients.
import { run, check, open, setUpAdmin, addRoom, joinRoom, directChat, sleep } from "../lib.mjs";

const pickLimit = (p, mib) =>
  p.ev(`(() => { const s = document.querySelector('[aria-label="File size"] select'); s.value = String(${mib} * 1048576); s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
const attach = (p, name, bytes) =>
  p.ev(`(() => { const input = document.querySelector('[aria-label="Attach file"]').previousElementSibling; const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(${bytes})], ${JSON.stringify(name)}, { type: "application/octet-stream" })); input.files = dt.files; input.dispatchEvent(new Event("change", { bubbles: true })); })()`);

await run("file-limit", async () => {
  // Ada stays in the admin panel (where the limit is set); Ben and Cy are in the room.
  const ada = await open("Ada");
  await setUpAdmin(ada);
  await addRoom(ada, "Files", "FILES2");
  const ben = await open("Ben");
  const cy = await open("Cy", 390, 844, "light");
  await joinRoom(ben, "FILES2");
  await joinRoom(cy, "FILES2");
  await sleep(1500);
  await directChat(ben, "Cy");

  await pickLimit(ada, 10);
  await ada.has("People in rooms follow it now");
  await sleep(600);

  await attach(ben, "big.bin", 11 * 1048576);
  check("a sender already in the room is told before sending", await ben.gets("over the 10.0 MiB limit"));
  await sleep(800);
  check("nothing reaches the other person", !(await cy.body()).includes("big.bin"));

  await attach(ben, "small.bin", 1048576);
  check("a file under the limit is offered", await cy.gets("small.bin"));
  await cy.press("Decline").catch(() => {});
  await sleep(800);

  await pickLimit(ada, 25);
  await sleep(800);
  await attach(ben, "medium.bin", 11 * 1048576);
  check("raising the limit takes effect at once", await cy.gets("medium.bin"));
});
