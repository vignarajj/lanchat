import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  LinkPreviewer,
  PreviewError,
  checkLinkUrl,
  isPublicAddress,
  parsePageMeta,
  type LinkPreviewOptions,
} from "../src/link-preview.ts";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
});

async function listen(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return `http://127.0.0.1:${address.port}`;
}

/** A previewer that may reach this machine's test pages. */
const local = (extra: Partial<LinkPreviewOptions> = {}) =>
  new LinkPreviewer({ enabled: true, anyPort: true, allowAddress: (ip) => ip === "127.0.0.1", timeoutMs: 2000, ...extra });

const reason = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
    return "resolved";
  } catch (error) {
    return error instanceof PreviewError ? error.reason : `other: ${String(error)}`;
  }
};

describe("address policy", () => {
  it("allows public addresses", () => {
    for (const ip of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:4700:4700::1111", "2a00:1450:4001::200e"]) {
      expect(isPublicAddress(ip), ip).toBe(true);
    }
  });

  it("refuses private, loopback, link-local, reserved and IPv4-embedding ranges", () => {
    for (const ip of [
      "10.1.2.3", "172.16.5.4", "172.31.255.255", "192.168.1.1", "127.0.0.1", "127.8.8.8", "169.254.169.254",
      "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1", "192.0.2.10",
      "::", "::1", "fe80::1", "fd12:3456::1", "fc00::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:8.8.8.8",
      "64:ff9b::a00:1", "2002:7f00:1::1", "2001:db8::1", "not-an-ip", "",
    ]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
  });
});

describe("link URLs", () => {
  it("accepts http and https on the default ports", () => {
    expect(checkLinkUrl("https://example.org/a?b=1#c").href).toBe("https://example.org/a?b=1#c");
    expect(checkLinkUrl("http://example.org:80/").href).toBe("http://example.org/");
    expect(checkLinkUrl("https://example.org:443/x").href).toBe("https://example.org/x");
  });

  it("refuses other schemes, credentials, other ports and long links", () => {
    for (const raw of ["ftp://example.org/", "javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "https://user:pw@example.org/", "not a url", ""]) {
      expect(() => checkLinkUrl(raw), raw).toThrow(PreviewError);
    }
    expect(() => checkLinkUrl("https://example.org:8443/")).toThrow("port");
    expect(() => checkLinkUrl(`https://example.org/${"a".repeat(2048)}`)).toThrow("bad-url");
  });
});

describe("page metadata", () => {
  const page = new URL("https://news.example.org/story/1");

  it("prefers Open Graph tags and resolves the picture URL", () => {
    const meta = parsePageMeta(
      `<html><head><title>Fallback</title>
       <meta content="Big &amp; Bold" property="og:title">
       <meta property='og:description' content='Line one
         line two &#8212; done'>
       <meta property="og:site_name" content="Example News">
       <meta property="og:image" content="/img/cover.png?x=1&amp;y=2">
       </head></html>`,
      page,
    );
    expect(meta).toEqual({
      title: "Big & Bold",
      description: "Line one line two — done",
      site: "Example News",
      image: "https://news.example.org/img/cover.png?x=1&y=2",
    });
  });

  it("falls back to <title> and the description meta tag", () => {
    const meta = parsePageMeta(`<title>\n  Plain   page </title><meta name="description" content="About it">`, page);
    expect(meta).toEqual({ title: "Plain page", description: "About it" });
  });

  it("caps long text and drops non-web picture URLs", () => {
    const meta = parsePageMeta(
      `<meta property="og:title" content="${"x".repeat(500)}"><meta property="og:image" content="javascript:alert(1)">`,
      page,
    );
    expect([...meta.title!].length).toBe(200);
    expect(meta.title!.endsWith("…")).toBe(true);
    expect(meta.image).toBeUndefined();
  });
});

describe("fetching previews", () => {
  it("builds a card with the page's picture as a data URL", async () => {
    const base = await listen((req, res) => {
      if (req.url === "/cover.png") {
        res.writeHead(200, { "content-type": "image/png" }).end(PNG);
        return;
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<meta property="og:title" content="Hello"><meta property="og:description" content="World"><meta property="og:image" content="/cover.png">`);
    });
    const card = await local().preview(`${base}/page`);
    expect(card).toEqual({
      url: `${base}/page`,
      site: "127.0.0.1",
      title: "Hello",
      description: "World",
      image: `data:image/png;base64,${PNG.toString("base64")}`,
    });
  });

  it("follows up to three redirects, re-checking each one", async () => {
    let hops = 0;
    const base = await listen((req, res) => {
      const n = Number(req.url!.slice(1) || "0");
      if (req.url === "/private") {
        res.writeHead(302, { location: "http://10.0.0.1/" }).end();
        return;
      }
      if (n < 3) {
        hops++;
        res.writeHead(302, { location: `/${n + 1}` }).end();
        return;
      }
      res.writeHead(200, { "content-type": "text/html" }).end("<title>Arrived</title>");
    });
    expect((await local().preview(`${base}/0`)).title).toBe("Arrived");
    expect(hops).toBe(3);
    expect(await reason(local().preview(`${base}/private`))).toBe("blocked");
    const endless = await listen((_req, res) => res.writeHead(301, { location: "/again" }).end());
    expect(await reason(local().preview(`${endless}/start`))).toBe("redirects");
  });

  it("refuses this machine and private networks by default", async () => {
    const base = await listen((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<title>secret</title>"));
    const strict = new LinkPreviewer({ enabled: true, anyPort: true, timeoutMs: 2000 });
    expect(await reason(strict.preview(base))).toBe("blocked");
    expect(await reason(strict.preview(base.replace("127.0.0.1", "localhost")))).toBe("blocked");
    expect(await reason(strict.preview("http://[::1]/"))).toBe("blocked");
    expect(await reason(strict.preview("http://169.254.169.254/latest/meta-data/"))).toBe("blocked");
  });

  it("reads gzip pages and caps the page size", async () => {
    const big = `<meta property="og:title" content="Compressed">${"<p>filler</p>".repeat(100_000)}`;
    const base = await listen((_req, res) => {
      res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }).end(gzipSync(big));
    });
    expect((await local().preview(base)).title).toBe("Compressed");
  });

  it("refuses non-HTML pages and skips pictures that are too large or not images", async () => {
    const base = await listen((req, res) => {
      if (req.url === "/doc.pdf") return void res.writeHead(200, { "content-type": "application/pdf" }).end("%PDF");
      if (req.url === "/huge.png") return void res.writeHead(200, { "content-type": "image/png" }).end(Buffer.alloc(1024 * 1024 + 1));
      if (req.url === "/fake.png") return void res.writeHead(200, { "content-type": "text/html" }).end("<b>no</b>");
      const image = req.url === "/a" ? "/huge.png" : "/fake.png";
      res.writeHead(200, { "content-type": "text/html" }).end(`<title>T</title><meta property="og:image" content="${image}">`);
    });
    expect(await reason(local().preview(`${base}/doc.pdf`))).toBe("content-type");
    expect((await local().preview(`${base}/a`)).image).toBeUndefined();
    expect((await local().preview(`${base}/b`)).image).toBeUndefined();
  });

  it("gives up at the deadline", async () => {
    const base = await listen((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.write("<title>");
      // Never finishes.
    });
    const started = Date.now();
    expect(await reason(local({ timeoutMs: 300 }).preview(base))).toBe("timeout");
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("caches a card for a while", async () => {
    let hits = 0;
    const base = await listen((_req, res) => {
      hits++;
      res.writeHead(200, { "content-type": "text/html" }).end(`<title>n${hits}</title>`);
    });
    let now = 0;
    const previewer = local({ now: () => now, cacheMs: 1000 });
    expect((await previewer.preview(base)).title).toBe("n1");
    expect((await previewer.preview(base)).title).toBe("n1");
    now = 2000;
    expect((await previewer.preview(base)).title).toBe("n2");
  });
});

describe("POST /link-preview", () => {
  async function mount(previewer: LinkPreviewer): Promise<string> {
    return listen((req, res) => previewer.handle(req, res));
  }

  function post(base: string, body: string, headers: Record<string, string> = { "content-type": "application/json" }, method = "POST") {
    return new Promise<{ status: number; json: { ok: boolean; reason?: string; card?: { title?: string } } }>((resolve, reject) => {
      const req = request(`${base}/link-preview`, { method, headers }, (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(text) }));
      });
      req.on("error", reject);
      req.end(body);
    });
  }

  it("returns a card", async () => {
    const page = await listen((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<title>Card</title>"));
    const api = await mount(local());
    const res = await post(api, JSON.stringify({ url: page }));
    expect(res.status).toBe(200);
    expect(res.json.ok).toBe(true);
    expect(res.json.card?.title).toBe("Card");
  });

  it("answers off, without an error status, when switched off", async () => {
    const api = await mount(new LinkPreviewer({ enabled: false }));
    expect(await post(api, JSON.stringify({ url: "https://example.org/" }))).toEqual({ status: 200, json: { ok: false, reason: "off" } });
  });

  it("checks method, origin, type and body", async () => {
    const api = await mount(local());
    const host = api.replace("http://", "");
    expect((await post(api, "", {}, "GET")).status).toBe(405);
    expect((await post(api, "{}", { "content-type": "application/json", origin: "https://evil.example" })).status).toBe(403);
    expect((await post(api, JSON.stringify({ url: "https://example.org/" }), { "content-type": "text/plain" })).status).toBe(415);
    expect((await post(api, "not json")).status).toBe(400);
    expect(await post(api, JSON.stringify({ url: "javascript:alert(1)" }))).toEqual({ status: 200, json: { ok: false, reason: "bad-url" } });
    expect((await post(api, JSON.stringify({ url: "x".repeat(5000) }))).status).toBe(413);
    // Its own pages may ask.
    const page = await listen((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<title>ok</title>"));
    expect((await post(api, JSON.stringify({ url: page }), { "content-type": "application/json", origin: `http://${host}` })).status).toBe(200);
  });

  it("limits each address per minute and reports failures", async () => {
    const api = await mount(local({ perMinute: 2 }));
    const blocked = JSON.stringify({ url: "http://10.0.0.1/" });
    // Expected outcomes are 200 so the browser logs nothing.
    expect(await post(api, blocked)).toEqual({ status: 200, json: { ok: false, reason: "blocked" } });
    expect((await post(api, blocked)).json).toEqual({ ok: false, reason: "blocked" });
    expect(await post(api, blocked)).toEqual({ status: 200, json: { ok: false, reason: "rate" } });
  });

  it("answers busy when too many previews are running", async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const slow = await listen((_req, res) => {
      void held.then(() => res.writeHead(200, { "content-type": "text/html" }).end("<title>slow</title>"));
    });
    const api = await mount(local({ maxInFlight: 1 }));
    const first = post(api, JSON.stringify({ url: `${slow}/one` }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await post(api, JSON.stringify({ url: `${slow}/two` }))).toEqual({ status: 200, json: { ok: false, reason: "busy" } });
    release();
    expect((await first).json.card?.title).toBe("slow");
  });
});
