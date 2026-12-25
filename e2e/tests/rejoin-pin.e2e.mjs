// The rejoin PIN, with one session per address on: a person's other browser gets their seat with their
// name and PIN, the first is told and stays out, a different person is still refused, the admin's reset
// frees a forgotten name, and a PIN can be changed. Every browser profile here is on one address.
import { run, check, open, setUpAdmin, addRoom, joinRoom, choosePin, sleep, startServer, stopServer, PIN } from "../lib.mjs";

const ROOM = "PIN234";
const TAKEN = "This room was opened in another tab or on another device.";

await run("rejoin-pin", async () => {
  await stopServer();
  await startServer({ env: { ONE_USER_PER_IP: "on" } });

  const admin = await open("Admin");
  await setUpAdmin(admin);
  await addRoom(admin, "Test room", ROOM);

  const laptop = await open("Ana");
  await laptop.set("code", ROOM);
  await laptop.press("Join room");
  check("a new name is asked to choose a PIN", await laptop.gets("Choose a 6-digit PIN"));
  await laptop.set("pin", PIN);
  await laptop.set("pin-again", "000000");
  check("and cannot join while the two differ", (await laptop.gets("The two PINs are not the same")) && !(await laptop.can("Join room")));
  await choosePin(laptop);
  check("and then is in the room", await laptop.gets("Only you so far"));
  await laptop.reload();
  check("a reload asks for no PIN", await laptop.gets("Only you so far", 20000));

  const phone = await open("Ana", 390, 844, "light");
  await joinRoom(phone, ROOM);
  check("another browser is asked for the PIN", await phone.gets("This name is taken here"));
  await phone.shot("pin-asked");
  await phone.set("pin", "000000");
  await phone.press("Join room");
  check("a wrong PIN says so, not that the address is in use", await phone.gets("That PIN is not right"));
  check("and closes nothing", await laptop.gets("Only you so far", 3000));
  await phone.set("pin", PIN);
  await phone.press("Join room");
  const inRoom = (p) => p.until(`!document.getElementById("code") && (document.body.innerText.includes(${JSON.stringify(ROOM)}))`, "in the room", 20000).then(() => true, () => false);
  check("the right PIN lets it in", await inRoom(phone));
  check("the first browser shows it joined elsewhere", await laptop.gets(TAKEN));
  await sleep(3000);
  check("and stays out", (await laptop.gets(TAKEN, 1000)) && !(await phone.gets(TAKEN, 1000)));

  // The first browser is one the server knows: no PIN, and it takes the seat back.
  await laptop.reload();
  await joinRoom(laptop, ROOM);
  check("a known browser comes back with no PIN", await laptop.gets("Only you so far", 20000));
  check("and the phone is told", await phone.gets(TAKEN));

  const ben = await open("Ben");
  await joinRoom(ben, ROOM);
  check("a different person from the same address is still refused", await ben.gets("one session per IP"));

  // Changing the PIN, from the browser that is in.
  await laptop.press("Settings");
  await laptop.press("Change PIN");
  await laptop.set("pin-current", PIN);
  await laptop.set("pin-next", "246802");
  await laptop.set("pin-next-again", "246802");
  await laptop.press("Save PIN");
  check("the PIN is changed", await laptop.gets("PIN changed."));
  const tablet = await open("Ana");
  await joinRoom(tablet, ROOM);
  await tablet.set("pin", PIN);
  await tablet.press("Join room");
  check("the old PIN no longer works", await tablet.gets("That PIN is not right"));

  // A forgotten PIN: the admin resets the name, and whoever is in under it goes back to choose a new one.
  await admin.ev(`[...document.querySelectorAll("summary")].find((s) => s.textContent.includes("Names and PINs")).click()`);
  await admin.has("Ana");
  await admin.press("Reset Ana");
  await admin.press("Reset PIN");
  check("the admin resets the name", await admin.gets("Ana can now choose a new PIN."));
  check("the browser in the room is told why it is out", await laptop.gets("The admin reset your name"));
  check("with the room still filled in", await laptop.ev(`document.getElementById("code").value === "${ROOM}"`));
  await choosePin(laptop, "975310");
  check("and is back once it has chosen one", await laptop.gets("Only you so far"));
});
