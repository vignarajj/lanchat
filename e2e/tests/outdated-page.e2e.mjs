// A page left open through a server upgrade speaks an old protocol and cannot rejoin: it must say
// to reload, and the button must do it.
import { run, check, roomWith, setPageInit, startServer, stopServer } from "../lib.mjs";

await run("outdated-page", async () => {
  // Once `window.__outdated` is set, this page's join frames carry the previous protocol number.
  setPageInit(`(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (window.__outdated && typeof data === "string" && data.includes('"type":"join"')) {
        const frame = JSON.parse(data);
        data = JSON.stringify({ ...frame, pv: frame.pv - 1 });
      }
      return send.call(this, data);
    };
  })()`);
  const [ana] = await roomWith("OLD234", ["Ana"]);
  await ana.ev(`window.__outdated = true`);
  await stopServer();
  await startServer();
  check("an outdated page is told to reload", await ana.gets("Reload this page to carry on", 40000));
  await ana.press("Reload");
  check("and reloading brings it back to the room", await ana.gets("Invite with QR code", 40000));
});
