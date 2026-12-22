// A game in a group of three: Ana invites Ben, they play to a win with a reload in the middle, Cal
// watches, and the chat shows the board, not a line per move.
import { run, check, roomWith, createGroup, openGroup, sleep, origin } from "../lib.mjs";

const cellName = (cell) => `Row ${Math.floor(cell / 3) + 1}, column ${(cell % 3) + 1}`;

await run("game", async () => {
  const [ana, ben, cal] = await roomWith("GAM234", ["Ana", "Ben", "Cal"]);
  await ana.press("People");
  await ana.has("2 of 2 connected");
  await createGroup(ana, "Play");
  await openGroup(ben, "Play");
  await openGroup(cal, "Play");

  await ana.press("Play a game");
  await ana.ev(`(() => { const s = document.querySelector("select"); s.value = [...s.options].find((o) => o.textContent === "Ben").value; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await ana.press("Tic-tac-toe");
  check("the invited person sees the invite", await ben.gets("Ana invites you"));
  check("the chat list does not show the text meant for old versions", !/update LAN Chat/.test(await ben.body()));
  await ben.press("Accept");
  check("the maker moves first", await ana.gets("Your turn"));

  const play = async (person, cell) => {
    await person.press(cellName(cell));
    await sleep(400);
  };
  await play(ana, 0);
  check("the move reaches the other player", await ben.gets("Your turn"));
  await play(ben, 3);

  // Ben reloads in the middle of the game and carries on.
  await ben.goto(`${origin()}/`);
  await ben.has("Invite with QR code", 40000);
  await openGroup(ben, "Play");
  check("the game is still there after a reload", await ben.gets("Ana’s turn"));
  await play(ana, 1);
  check("and goes on", await ben.gets("Your turn", 30000));
  await play(ben, 4);
  await play(ana, 2);

  check("the winner is told", await ana.gets("You won"));
  check("and the other player", await ben.gets("Ana won"));
  check("someone watching sees the result", await cal.gets("Ana won"));
  check("someone watching has no buttons to play", !(await cal.body()).includes("Rematch"));
  await ben.view(390, 800);
  check(
    "the board fits a phone, with cells big enough to tap",
    await ben.ev(`(() => { const c = [...document.querySelectorAll('[aria-label="Tic-tac-toe game"] .grid button')]; return c.length === 9 && c.every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= 390 && r.width >= 44; }); })()`),
  );
  await ben.shot("game-phone");
  check("the chat list does not still say it is the winner's turn", !(await ana.body()).includes("Your turn in Tic-tac-toe"));
  check("moves are not lines in the chat", !/Tic-tac-toe move|Tic-tac-toe: accepted/.test(await ana.body()));

  // One move of connect four: the disc falls to the bottom, on the phone-sized page.
  await ana.press("Play a game");
  await ana.ev(`(() => { const s = document.querySelector("select"); s.value = [...s.options].find((o) => o.textContent === "Ben").value; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await ana.press("Connect four");
  await ben.has("Ana invites you");
  await ben.press("Accept");
  await ana.until(`[...document.querySelectorAll('[aria-label="Connect four game"] .grid button')].some((b) => !b.disabled)`, "Ana to move");
  await ana.ev(`document.querySelectorAll('[aria-label="Connect four game"] .grid button')[3].click()`);
  await ben.until(`document.querySelectorAll('[aria-label="Connect four game"] .grid button')[38]?.getAttribute("aria-label").endsWith("blue")`, "the disc at the bottom");
  check("a connect four disc falls to the bottom row", true);
  check(
    "its columns are big enough to tap on a phone",
    await ben.ev(`[...document.querySelectorAll('[aria-label="Connect four game"] .grid button')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= 390 && r.width >= 44; })`),
  );
  await ben.shot("connect-four-phone");
});
