// First-time admin setup, sign out, wrong and right sign-in, reload, another browser, and the lockout.
import { run, check, open, origin, BTN } from "../lib.mjs";

const dialog = (p) => p.ev(`document.querySelector("[role=dialog]")?.innerText ?? ""`);

await run("admin", async () => {
  const a = await open("Asha");
  await a.goto(`${origin()}/admin`);
  await a.until(`!!document.getElementById("admin-new")`, "setup form");
  await a.set("admin-new", "246810");
  await a.set("admin-again", "246811");
  await a.press("Set passcode");
  check("a passcode that does not match is refused", (await dialog(a)).includes("do not match"));
  await a.set("admin-again", "246810");
  await a.press("Set passcode");
  await a.until(`!!(${BTN("Sign out of admin")})`, "signed in");
  check("signed in after setup", true);
  await a.press("Sign out of admin");
  await a.set("admin-passcode", "000000");
  await a.press("Sign in");
  await a.until(`document.querySelector("[role=dialog]").innerText.includes("not right")`, "refusal");
  check("a wrong passcode is refused", true);
  await a.set("admin-passcode", "246810");
  await a.press("Sign in");
  await a.until(`!!(${BTN("Sign out of admin")})`, "signed in again");
  check("the right passcode signs in", true);
  await a.reload();
  await a.until(`!!(${BTN("Sign out of admin")})`, "still signed in after reload");
  check("a reload of /admin stays on the admin screen, signed in", await a.ev(`location.pathname === "/admin"`));

  const b = await open("Ben", 390, 844, "light");
  await b.goto(`${origin()}/admin`);
  await b.until(`!!document.getElementById("admin-passcode")`, "sign-in form");
  check("another browser must sign in", true);
  for (let i = 0; i < 5; i++) {
    await b.set("admin-passcode", "111111");
    await b.press("Sign in");
  }
  await b.set("admin-passcode", "246810");
  await b.press("Sign in");
  check("five wrong tries make it wait", (await dialog(b)).includes("Try again in 1 minute"));
});
