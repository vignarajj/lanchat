// Asking to join a listed room, with the rejoin PIN: a new person is let in and then chooses a PIN
// without asking again; their other browser gives the PIN before anyone in the room is asked.
import { run, check, open, setUpAdmin, addRoom, joinRoom, choosePin, sleep, PIN } from "../lib.mjs";

const ROOM = "ASK234";
const LISTED = `document.querySelector('[role="switch"][aria-label="Show in nearby rooms"]')`;

await run("rejoin-pin-ask", async () => {
  const admin = await open("Admin");
  await setUpAdmin(admin);
  await addRoom(admin, "Lounge", ROOM);
  await admin.ev(`[...document.querySelectorAll("button[aria-expanded]")].find((b) => b.textContent.includes("Lounge")).click()`);
  await admin.until(`!!${LISTED}`, "the listing switch");
  await admin.ev(`${LISTED}.click()`);

  const ben = await open("Ben");
  await joinRoom(ben, ROOM);

  const laptop = await open("Ana");
  await laptop.press("Ask to join Lounge");
  await ben.press("Let in");
  check("a new person who is let in then chooses a PIN", await laptop.gets("Choose a 6-digit PIN", 20000));
  await choosePin(laptop);
  const inRoom = (p) => p.until(`!document.getElementById("code") && document.body.innerText.includes("${ROOM}")`, "in the room", 20000).then(() => true, () => false);
  check("and is in, without asking a second time", await inRoom(laptop));

  const phone = await open("Ana", 390, 844, "light");
  await phone.press("Ask to join Lounge");
  check("another browser is asked for the PIN first", await phone.gets("is taken in Lounge"));
  await sleep(1000);
  check("and the members are not asked until it is given", !(await ben.body()).includes("Let in"));
  await phone.shot("ask-pin");
  await phone.set("ask-pin", "000000");
  await phone.press("Ask with PIN");
  check("a wrong PIN is refused there too", await phone.gets("That PIN is not right"));
  await phone.set("ask-pin", PIN);
  await phone.press("Ask with PIN");
  await ben.press("Let in");
  check("with it, the request goes through and no PIN is asked again", await inRoom(phone));
  check("and the first browser is told", await laptop.gets("This room was opened in another tab or on another device."));
});
