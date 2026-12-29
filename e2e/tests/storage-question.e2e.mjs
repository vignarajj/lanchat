// Firefox asks the person before it promises to keep storage, and navigator.storage.persist() stays
// unanswered until they reply. Nothing the app does may wait for that answer.
import { run, check, roomWith, directChat, setPageInit } from "../lib.mjs";

await run("storage-question", async () => {
  setPageInit(`
    navigator.storage.persisted = async () => false;
    navigator.storage.persist = () => new Promise(() => {});`);
  const [ana, ben] = await roomWith("ASK234", ["Ana", "Ben"]);
  await directChat(ana, "Ben");
  await ana.say("kept over a reload");
  check("a message arrives while the question is unanswered", await ben.gets("kept over a reload"));
  await ana.reload();
  check("a reload comes back to the room", await ana.gets("Invite with QR code", 20000));
  check("with the chat and its history", await ana.gets("kept over a reload", 20000));
});
