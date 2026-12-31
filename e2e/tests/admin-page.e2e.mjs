// The main page only joins. The admin has a page of their own at /admin, which a refresh keeps, and where
// rooms are made. A name belongs to one person in a room.
import { BTN, check, joinRoom, open, origin, run, setUpAdmin, addRoom, sleep } from "../lib.mjs";

await run("admin-page", async () => {
  // A server nobody has set up yet.
  const first = await open("Ana");
  await sleep(500);
  const home = await first.body();
  check("the server defaults to local link cards", await first.ev('fetch("/health").then(r => r.json()).then(h => h.linkPreviews === false)'));
  await first.view(320, 568);
  await first.set("code", "ABC!23");
  check("invalid room codes stay local", await first.ev(`document.querySelector("#code").getAttribute("aria-invalid") === "true" && (${BTN("Join room")}).disabled`));
  await first.set("code", "abc234");
  check("a valid code enables Join within the first phone screen", await first.ev(`!(${BTN("Join room")}).disabled && (${BTN("Join room")}).getBoundingClientRect().bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth`));
  await first.view(1280, 800);
  check("the main page offers Join room, no Create and no Admin", home.includes("Join room") && !/Create a room|Create room/.test(home) && !(await first.can("Admin")));
  check("and says the server has no rooms yet", home.includes("no rooms yet"));
  const hint = await first.ev(`(() => { const d = document.querySelector("[data-certificate-help]"); const a = d?.querySelector("a[href='/lanchat.crt']"); return { there: !!d, link: !!a, download: a?.getAttribute("download"), open: d?.open }; })()`);
  check("the main page offers the certificate, closed until asked for, with a download link", hint.there && hint.link && hint.download === "lanchat.crt" && hint.open === false);
  await first.ev(`document.querySelector("[data-certificate-help] summary").click()`);
  const help = await first.body();
  check("with steps for Mac, Windows, iPhone and Android", ["Mac:", "Windows:", "iPhone / iPad:", "Android:"].every((w) => help.includes(w)));
  const served = await first.ev(`fetch("/lanchat.crt").then(async (r) => ({ status: r.status, body: await r.text() }))`);
  check("the download is a certificate and never a key", served.status === 200 && served.body.includes("BEGIN CERTIFICATE") && !served.body.includes("PRIVATE KEY"));
  await first.shot("main-page-certificate");

  // The admin's page: set up, refresh, still there.
  await setUpAdmin(first);
  check("setting up lands on the admin screen, signed in", await first.can("Sign out of admin"));
  await first.reload();
  await first.until(`!!(${BTN("Sign out of admin")})`, "still signed in after a refresh");
  check("a refresh stays on /admin, signed in, instead of going to the main page", await first.ev(`location.pathname === "/admin"`));
  const slash = await first.ev(`fetch("/admin/").then((r) => r.headers.get("content-type") + " " + r.status)`);
  check("/admin/ with a slash is the page too", slash.startsWith("text/html") && slash.endsWith("200"));

  // Where people join: this computer's addresses as people type them, with the certificate's verdict.
  await first.until(`!!document.querySelector('[aria-label="Where people join"]')`, "the join addresses section");
  const rows = await first.ev(`[...document.querySelectorAll('[aria-label="Where people join"] li')].map((li) => li.innerText)`);
  const text = await first.body();
  check(
    "the admin sees where people join, each address with the certificate's verdict",
    rows.length > 0 ? rows.every((row) => /^https:\/\/\d+\.\d+\.\d+\.\d+:\d+/.test(row) && /Certificate OK|warning/.test(row)) : /no network address/.test(text),
  );
  if (rows.length > 0) {
    await first.ev(`document.querySelector('[aria-label^="QR code for https://"]').click()`);
    await first.until(`!!document.querySelector('svg[aria-label^="QR code for https://"]')`, "the QR code");
    check("and a QR code on request", true);
  }

  // Rooms are made there; Close goes back to the main page, which still only joins.
  await first.setByLabel("Room code (optional)", "XYZ!23");
  check("admin cannot create an invalid code", await first.ev(`document.querySelector('[aria-label="Room code (optional)"]').closest("form").querySelector("button[type=submit]").disabled`));
  await addRoom(first, "Test room", "ADM234");
  await first.press("Close");
  check("Close goes back to the main page", await first.ev(`location.pathname === "/" && !!document.getElementById("nick")`));
  check("which still has no Create or Admin, even for the signed-in admin", !/Create a room|Create room/.test(await first.body()) && !(await first.can("Admin")));
  await joinRoom(first, "ADM234");
  await first.has("Invite with QR code");
  await first.has("Welcome to Test room");
  const header = await first.ev(`document.querySelector(".workspace-list").innerText`);
  check("the room is called by its name, with its code under it", header.includes("Test room") && header.includes("Code ADM234"));
  await first.press("Settings");
  await first.has("Save diagnostics");
  check("Settings has no Admin entry", !(await first.body()).includes("manage rooms"));

  // A name belongs to one person in a room.
  const second = await open("Ana");
  await joinRoom(second, "ADM234");
  check("another browser needs that person's PIN to use the name", await second.gets("This name is taken here"));
  check("and the first person is still alone in it", await first.gets("Only you so far", 3000));
});
