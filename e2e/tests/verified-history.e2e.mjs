// Two real WebRTC links and a second browser behind the same address.
import { check, choosePin, joinRoom, open, roomWith, run } from "../lib.mjs";

await run("verified-history", async () => {
  const [ana, ben] = await roomWith("SIG234", ["Ana", "Ben"]);
  for (const p of [ana, ben]) {
    await p.press("People");
    await p.press("Verify device");
  }
  const code = p => p.ev('document.querySelector("p.select-all")?.textContent');
  const value = await code(ana);
  if (!value || value !== await code(ben)) throw Error("Comparison codes differ");
  check("codes match on both devices", value.split(" ").length === 8);
  for (const p of [ana, ben]) await p.press("Codes match");
  await ana.press("Message Ben");
  await ben.press("Message Ana");
  await ana.say("Verified hello");
  await ben.has("Verified hello");
  const shield = '!!document.querySelector(\'[aria-label="Verified sender device"]\')';
  await ben.until(shield, "verified message");
  const protectedHistory = await ben.ev(`new Promise((done, fail) => {
    const request = indexedDB.open("lanchat");
    request.onerror = () => fail(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(["messages", "conversations", "keys"]);
      const messages = tx.objectStore("messages").getAll();
      const chats = tx.objectStore("conversations").getAll();
      const device = tx.objectStore("keys").get("device");
      tx.onabort = () => fail(tx.error);
      tx.oncomplete = () => {
        db.close();
        done(messages.result.length === 1 && messages.result.every(m => !m.text && m.sealed?.bytes.byteLength > 0)
          && chats.result.length === 1 && chats.result.every(c => !c.lastPreview && !c.draft && c.previewBox && c.draftBox)
          && !device.result.history && !device.result.sender && device.result.signer.box.bytes.byteLength > 0);
      };
    };
  })`);
  check("chat bodies and previews are encrypted on disk", protectedHistory);
  await ben.reload();
  await ben.has("Verified hello");
  await ben.until(shield, "verification after reload");
  check("history and verification survive reload", true);
  const other = await open("Ana");
  await joinRoom(other, "SIG234");
  await other.press("Not you? Join as Ana 2");
  await choosePin(other);
  await other.press("People");
  check("one click resolves the duplicate name", await other.gets("Ana 2"));
});
