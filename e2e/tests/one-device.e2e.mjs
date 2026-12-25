// One device, one user: a second person from an address that is already in the room is refused, with a
// plain message. The other browser checks start the server with this off (everyone is on one address).
import { check, joinRoom, open, run, setUpAdmin, addRoom, startServer, stopServer } from "../lib.mjs";

await run("one-device", async () => {
  await stopServer();
  await startServer({ env: { ONE_USER_PER_IP: "on" } });

  const ana = await open("Ana");
  await setUpAdmin(ana);
  await addRoom(ana, "Test room", "DEV234");
  await ana.press("Close");
  await joinRoom(ana, "DEV234");
  check("the first person is in the room", await ana.gets("Only you so far"));

  // Another browser profile on the same computer, under another name. (Under the same name it is the same
  // person asking for their seat: see rejoin-pin.e2e.mjs.)
  const other = await open("Cal");
  await joinRoom(other, "DEV234");
  check("strict policy never suggests a futile rename", await other.gets("one session per IP") && !(await other.can("Join as Cal 2")));
  const ben = await open("Ben");
  await joinRoom(ben, "DEV234");
  check("a second name from the same address is refused, in plain words", await ben.gets("one session per IP"));
  check("the first person is still alone in it", await ana.gets("Only you so far"));
  await ben.shot("refused");
});
