// The admin's room list: add, who is online, nearby listing, lock, rename, delete, and signing in from inside a room.
import { run, check, open, origin, setUpAdmin, addRoom, joinRoom, sleep, BTN } from "../lib.mjs";

const rowFor = (name) => `[...document.querySelectorAll("button[aria-expanded]")].find((b) => b.textContent.includes(${JSON.stringify(name)}))`;
const toggle = (label) => `document.querySelector('[role="switch"][aria-label="${label}"]')`;
const openRow = async (p, name) => {
  await p.until(`!!(${rowFor(name)})`, `row ${name}`);
  await p.ev(`(${rowFor(name)}).click()`);
  await sleep(250);
};
const flip = async (p, label) => {
  await p.until(`!!${toggle(label)} && !${toggle(label)}.disabled`, label);
  await p.ev(`${toggle(label)}.click()`);
  await sleep(500);
};

await run("room-panel", async () => {
  const ada = await open("Ada");
  await setUpAdmin(ada);
  await ada.has("No rooms yet");
  await addRoom(ada, "Design", "DSGN42");
  await addRoom(ada, "Support");
  check("rooms are added from the list, one with an old code", (await ada.body()).includes("DSGN42"));
  await openRow(ada, "Design");

  const ben = await open("Ben");
  await ben.set("code", "DSGN42");
  await ben.press("Join room");
  await ben.has("Invite with QR code");
  await ada.has("1 here");
  check("the list shows who is online", true);

  await flip(ada, "Show in nearby rooms");
  const cy = await open("Cy", 390, 844, "light");
  check("a listed room with someone in it shows nearby", await cy.gets("Design"));

  await flip(ada, "Lock");
  await ben.press("People");
  check("people inside see the lock without reloading", await ben.gets("Locked"));
  await flip(ada, "Lock");

  await ada.ev(`(() => { const e = document.querySelector('[aria-label="Room name"]'); e.value = "Design crit"; e.dispatchEvent(new Event("input", { bubbles: true })); e.closest("form").requestSubmit(); })()`);
  await ada.has("Design crit");
  check("a rename reaches the nearby list", await cy.gets("Design crit"));

  // Joining a room as the admin gives the controls; the panel is at /admin, and the sign-in is kept there.
  await ada.press("Close");
  await joinRoom(ada, "DSGN42");
  await ada.has("Invite with QR code");
  await ada.press("People");
  check("the admin joining from the list has the controls", await ada.gets("Lock room"));
  await ada.press("Chats"); // the page that comes back behind /admin has no room controls to mix up with the panel's
  await ada.goto(`${origin()}/admin`);
  await ada.until(`!!(${BTN("Sign out of admin")})`, "the panel, still signed in");
  await openRow(ada, "Design crit");
  check("the panel opens again at /admin, signed in, and counts the people in the room", await ada.gets("2 here", 20000));

  await ada.press("Delete");
  await ada.press("Delete room");
  check("deleting a room tells the people inside", await ben.gets("That room was deleted"));
  await sleep(500);
  check("the deleted room leaves the list", !(await ada.body()).includes("Design crit"));

  // Someone already inside goes to /admin, signs in, comes back and has the controls; then signs out there.
  const dee = await open("Dee");
  const support = await ada.ev(`(${rowFor("Support")}).textContent.match(/[A-Z2-9]{6}/)[0]`);
  await joinRoom(dee, support);
  await dee.has("Invite with QR code");
  await dee.goto(`${origin()}/admin`);
  await dee.set("admin-passcode", "246810");
  await dee.press("Sign in");
  await dee.has("Sign out of admin");
  await dee.press("Close");
  await dee.press("People");
  check("signing in at /admin from a tab that is in a room gives its controls", await dee.gets("Lock room", 20000));
  await dee.goto(`${origin()}/admin`);
  await dee.press("Sign out of admin");
  await dee.press("Close");
  await dee.press("People");
  await sleep(500);
  check("signing out takes the controls away", !(await dee.body()).includes("Lock room"));
});
