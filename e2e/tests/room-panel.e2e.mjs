// The admin's room list: add, who is online, nearby listing, lock, rename, delete, and signing in from inside a room.
import { run, check, open, setUpAdmin, addRoom, sleep, BTN } from "../lib.mjs";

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

  // Joining a room as the admin gives the controls, and Settings leads back to the panel.
  await ada.press("Close");
  await ada.set("code", "DSGN42");
  await ada.press("Join room");
  await ada.has("Invite with QR code");
  await ada.press("People");
  check("the admin joining from the list has the controls", await ada.gets("Lock room"));
  await ada.press("Settings");
  await ada.has("Signed in: rooms and server settings");
  await ada.ev(`[...document.querySelectorAll("button")].find((b) => b.textContent.includes("Signed in: rooms")).click()`);
  await openRow(ada, "Design crit");
  check("the panel opens from Settings inside a room", (await ada.body()).includes("2 here"));

  await ada.press("Delete");
  await ada.press("Delete room");
  check("deleting a room tells the people inside", await ben.gets("That room was deleted"));
  await sleep(500);
  check("the deleted room leaves the list", !(await ada.body()).includes("Design crit"));

  // Someone already inside signs in as admin and gets the controls, then signs out.
  const dee = await open("Dee");
  const support = await ada.ev(`(${rowFor("Support")}).textContent.match(/[A-Z2-9]{6}/)[0]`);
  await dee.set("code", support);
  await dee.press("Join room");
  await dee.has("Invite with QR code");
  await dee.press("Settings");
  await dee.has("Sign in to manage rooms");
  await dee.ev(`[...document.querySelectorAll("button")].find((b) => b.textContent.includes("Sign in to manage rooms")).click()`);
  await dee.set("admin-passcode", "246810");
  await dee.press("Sign in");
  await dee.has("Sign out of admin");
  await dee.press("Close");
  await dee.press("People");
  check("signing in from inside a room gives its controls", await dee.gets("Lock room"));
  await dee.press("Settings");
  await dee.ev(`[...document.querySelectorAll("button")].find((b) => b.textContent.includes("Signed in: rooms")).click()`);
  await dee.press("Sign out of admin");
  await dee.press("Close");
  await dee.press("People");
  await sleep(500);
  check("signing out takes the controls away", !(await dee.body()).includes("Lock room"));
});
