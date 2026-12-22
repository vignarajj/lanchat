// Two people in a room: a direct message each way, and a very long message that arrives whole.
import { run, check, roomWith, directChat, sleep } from "../lib.mjs";

await run("direct-chat", async () => {
  const [ana, ben] = await roomWith("DIR234", ["Ana", "Ben"]);
  await ana.press("People");
  await ana.has("1 of 1 connected");
  await directChat(ana, "Ben");
  await ana.say("hello Ben");
  check("a direct message arrives", await ben.gets("hello Ben"));
  await directChat(ben, "Ana");
  await ben.say("hello Ana");
  check("and the reply comes back", await ana.gets("hello Ana"));

  await ana.press("Pin chat");
  await ana.until(`!!document.querySelector('[aria-label="Pinned"]')`, "the pin in the list");
  await ana.reload();
  await ana.has("Invite with QR code", 40000);
  await ana.until(`!!document.querySelector('[aria-label="Pinned"]')`, "the pin after a reload", 30000);
  check("a pinned chat stays pinned after a reload", true);
  await directChat(ana, "Ben");

  // No length wording and no cut: 2,500 lines go as one message.
  const long = Array.from({ length: 2500 }, (_, i) => `row ${i} 😀 é`).join("\n");
  await ana.insert(long);
  check("the box shows no length limit", !/KiB|too long|characters left|limit/i.test(await ana.body()));
  await ana.press("Send message");
  check("a very long message arrives whole", await ben.gets("row 2499 😀 é", 20000));
  await sleep(300);
  check("its first line is there too", (await ben.body()).includes("row 0 😀 é"));
});
