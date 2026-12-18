// Only the admin makes rooms; members join by code; the passcode and rooms survive a server restart.
import { run, check, open, setUpAdmin, addRoom, joinRoom, room, sleep, startServer, stopServer } from "../lib.mjs";

await run("rooms", async () => {
  const ada = await open("Ada");
  await setUpAdmin(ada);
  // Rooms are made on the admin's page, then joined by code like anyone else.
  await addRoom(ada, "Design", "DSN234");
  await ada.press("Close");
  await joinRoom(ada, "DSN234");
  await ada.has("Invite with QR code");
  const code = await room(ada);
  check(`the admin makes a room on /admin and joins it (${code})`, code === "DSN234");
  await ada.press("People");
  await ada.has("Lock room");
  check("the admin has the owner controls", (await ada.body()).includes("You're the admin"));

  const ben = await open("Ben");
  await sleep(400);
  check("nobody is offered Create or Admin on the main page", !/Create a room|Admin/.test((await ben.body()).replace(/Admin: /g, "")));
  const refused = await ben.ev(`fetch("/admin/rooms", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.status)`);
  check("a hand-made create request is refused", refused === 401);
  await ben.set("code", "ZZZZZZ");
  await ben.press("Join room");
  check("an unknown code gets a plain message", await ben.gets("There is no room with that code"));
  await ben.set("code", code);
  await ben.press("Join room");
  await ben.has("Invite with QR code");
  await ben.press("People");
  await ben.has("Admin: Ada");
  check("members see who the admin is, and no controls", !(await ben.body()).includes("Lock room"));

  // A passcode, then a restart.
  await ada.set("room-passcode", "open sesame");
  await ada.ev(`document.getElementById("room-passcode").closest("form").requestSubmit()`);
  await ada.has("New people need the passcode to join");
  await stopServer();
  await startServer();
  await ada.reload();
  await ben.reload();
  await ada.has("Invite with QR code", 20000);
  await ben.has("Invite with QR code", 20000);
  check("both are back in the room after a restart", true);

  const cy = await open("Cy", 390, 844, "light");
  await cy.set("code", code);
  await cy.press("Join room");
  check("the passcode survived the restart", await cy.gets("This room needs a passcode"));
  await ada.press("People");
  await sleep(500);
  check("owner controls wait for the admin to sign in again", !(await ada.body()).includes("Lock room"));
});
