// The main page only joins. The admin has a page of their own at /admin, which a refresh keeps, and where
// rooms are made. A name belongs to one person in a room.
import { BTN, check, joinRoom, open, origin, run, setUpAdmin, addRoom, sleep } from "../lib.mjs";

await run("admin-page", async () => {
  // A server nobody has set up yet.
  const first = await open("Ana");
  await sleep(500);
  const home = await first.body();
  check("the main page offers Join room, no Create and no Admin", home.includes("Join room") && !/Create a room|Create room/.test(home) && !(await first.can("Admin")));
  check("and says the server has no rooms yet", home.includes("no rooms yet"));

  // The admin's page: set up, refresh, still there.
  await setUpAdmin(first);
  check("setting up lands on the admin screen, signed in", await first.can("Sign out of admin"));
  await first.reload();
  await first.until(`!!(${BTN("Sign out of admin")})`, "still signed in after a refresh");
  check("a refresh stays on /admin, signed in, instead of going to the main page", await first.ev(`location.pathname === "/admin"`));
  const slash = await first.ev(`fetch("/admin/").then((r) => r.headers.get("content-type") + " " + r.status)`);
  check("/admin/ with a slash is the page too", slash.startsWith("text/html") && slash.endsWith("200"));

  // Rooms are made there; Close goes back to the main page, which still only joins.
  await addRoom(first, "Test room", "ADM234");
  await first.press("Close");
  check("Close goes back to the main page", await first.ev(`location.pathname === "/" && !!document.getElementById("nick")`));
  check("which still has no Create or Admin, even for the signed-in admin", !/Create a room|Create room/.test(await first.body()) && !(await first.can("Admin")));
  await joinRoom(first, "ADM234");
  await first.has("Invite with QR code");
  await first.press("Settings");
  await first.has("Save diagnostics");
  check("Settings has no Admin entry", !(await first.body()).includes("manage rooms"));

  // A name belongs to one person in a room.
  const second = await open("Ana");
  await joinRoom(second, "ADM234");
  check("the same name is refused in the room, in plain words", await second.gets("already uses that name"));
  check("and the first person is still alone in it", await first.gets("Only you so far", 3000));
});
