// Notes: save a message and a code block from a chat, edit one, keep them over a reload, format JSON,
// and erase everything.
import { run, check, roomWith, directChat, sleep } from "../lib.mjs";

await run("notes", async () => {
  const [ana, ben] = await roomWith("NOT234", ["Ana", "Ben"]);
  await ana.press("People");
  await ana.has("1 of 1 connected");
  await directChat(ana, "Ben");
  await directChat(ben, "Ana");
  await ben.say("the wifi word is otter");
  await ana.has("the wifi word is otter");
  await ana.press("Save to notes");
  await ana.has("Saved to notes");

  await ben.say("```js\nconst otter = 1;\n```");
  await ana.until(`!!document.querySelector('.code-bar button[data-code="save"]')`, "the Save button on a code block");
  await ana.ev(`document.querySelector('.code-bar button[data-code="save"]').click()`);
  await sleep(500);

  await ana.press("Notes");
  check("a saved code block is a code note", await ana.gets("CODE · const otter = 1;"));
  check("the saved message is in notes", await ana.gets("the wifi word is otter"));

  await ana.press("New note");
  await ana.setByLabel("Note title", "Config");
  await ana.setByLabel("Note", '{"a":1,"b":[2]}');
  await ana.ev(`(() => { const s = document.querySelector('[aria-label="Note type"]'); s.value = "json"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await ana.press("Format JSON");
  check("JSON is formatted", await ana.ev(`document.querySelector('textarea[aria-label="Note"]').value.includes('\\n  "a": 1')`));
  await ana.until(`document.querySelector('[aria-label="Note title"]')?.parentElement.querySelector('[role="status"]')?.textContent === "Saved"`, "the note saved");

  await ana.reload();
  await ana.has("Invite with QR code", 40000);
  await ana.press("Notes");
  check("notes are still there after a reload", (await ana.gets("Config")) && (await ana.gets("otter")));

  await ana.setByLabel("Search notes", "OTTER wifi");
  check("search finds a note by its words", (await ana.gets("the wifi word is otter")) && (await ana.ev(`!document.body.innerText.includes("Config")`)));
  await ana.setByLabel("Search notes", "nothing like this");
  check("search says when nothing matches", await ana.gets("No note has those words."));
  await ana.setByLabel("Search notes", "");

  await ana.view(390, 800);
  check("the phone bar holds six tabs without scrolling", await ana.ev(`[...document.querySelectorAll('nav[aria-label="Main"] button')].filter((b) => b.offsetParent).every((b) => b.getBoundingClientRect().right <= 390)`));
  await ana.shot("notes-phone");
  await ana.view(1280, 800);

  await ana.press("Settings");
  await ana.press("Clear all history");
  await ana.press("Clear everything");
  await sleep(1500);
  await ana.press("Notes");
  check("erasing removes the notes", await ana.gets("No notes yet"));
});
