// Real clients exchange the finished card. Stub the preview response so no website is contacted.
import { check, directChat, roomWith, run, setPageInit, sleep } from "../lib.mjs";

process.env.LINK_PREVIEWS = "on";
await run("preview-consent", async () => {
  setPageInit(`
    window.previewRequests = [];
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (new URL(input.url ?? input, location.href).pathname === "/link-preview") {
        window.previewRequests.push(JSON.parse(init.body).url);
        return Response.json({ ok: true, card: { title: "Workshop agenda" } });
      }
      return originalFetch(input, init);
    };
  `);
  const [ana, ben] = await roomWith("URL234", ["Ana", "Ben"]);
  await directChat(ana, "Ben");
  await directChat(ben, "Ana");
  await ana.type("https://example.org/agenda#section");
  await ana.has("Get link preview");
  await sleep(800);
  check("typing does not send the draft URL", await ana.ev("window.previewRequests.length === 0"));
  await ana.press("Get link preview");
  await ana.has("Workshop agenda");
  check("only the requested site and path were shared", await ana.ev(
    'window.previewRequests.length === 1 && window.previewRequests[0] === "https://example.org/agenda"'));
  await ana.press("Send message");
  await ben.has("Workshop agenda");
  check("the receiver uses the original URL without fetching a preview", await ben.ev(
    `window.previewRequests.length === 0 && !!document.querySelector('a[title="https://example.org/agenda#section"]')`));
});
