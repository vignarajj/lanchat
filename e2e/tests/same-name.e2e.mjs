// Joining again from another browser under the same name does not list yourself as an offline person.
import { run, check, roomWith, open, joinRoom, sleep, PIN } from "../lib.mjs";

await run("same-name", async () => {
  const [ana, ben] = await roomWith("SNM234", ["Ana", "Ben"]);
  await ana.press("People");
  await ana.has("Ben");
  await ana.goto("about:blank");
  await sleep(1000);
  const other = await open("Ana");
  await joinRoom(other, "SNM234");
  await other.set("pin", PIN);
  await other.press("Join room");
  await other.press("People");
  await other.has("Ben");
  await sleep(1000);
  check("your own name is not listed as offline", await other.ev(`!document.body.innerText.includes("Offline")`));
  await ben.press("People");
  check("others see one Ana", await ben.ev(`!document.body.innerText.includes("Offline")`));
});
