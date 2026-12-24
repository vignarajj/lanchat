import { describe, expect, it } from "vitest";
import { cardSite, fetchLinkCard, firstLink, linkify, makeCardImage, plainCard } from "./links.ts";
import {
  LINK_DESCRIPTION_MAX,
  LINK_IMAGE_MAX,
  LINK_SITE_MAX,
  LINK_TITLE_MAX,
  LINK_URL_MAX,
  conversationIdFor,
  decodeFrame,
  encodeFrame,
  parseLinkCard,
  type MessageFrame,
} from "./wire.ts";
import * as server from "../../../server/src/link-preview.ts";
import { Messenger } from "./messaging.ts";
import { MemoryChatStorage } from "./storage-memory.ts";
import type { Profile } from "./profile.ts";
import type { StickerCanvas } from "./stickers.ts";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const WEBP = "data:image/webp;base64,UklGRg==";

describe("finding links", () => {
  it("keeps credentials and fragments out of preview requests and preserves the sender's link", async () => {
    const bodies: string[] = [];
    const fetcher: typeof fetch = async (_, init) => {
      bodies.push(String(init?.body));
      return new Response(JSON.stringify({ ok: true, card: { title: "Project" } }));
    };
    const url = "https://example.org/project?q=1#local";
    expect((await fetchLinkCard(url, { fetch: fetcher })).url).toBe(url);
    const privateUrl = "https://name:secret@example.org/";
    expect(firstLink(privateUrl)).toBeNull();
    await fetchLinkCard(privateUrl, { fetch: fetcher });
    await fetchLinkCard(url, { fetch: fetcher, signal: AbortSignal.abort() });
    expect(bodies).toEqual([JSON.stringify({ url: "https://example.org/project?q=1" })]);
  });

  it("splits text into plain parts and http(s) links", () => {
    expect(linkify("see https://example.org/a?b=1 and http://x.test/y.")).toEqual([
      { text: "see " },
      { text: "https://example.org/a?b=1", href: "https://example.org/a?b=1" },
      { text: " and " },
      { text: "http://x.test/y", href: "http://x.test/y" },
      { text: "." },
    ]);
    expect(linkify("no links here")).toEqual([{ text: "no links here" }]);
  });

  it("trims sentence punctuation but keeps balanced brackets", () => {
    expect(firstLink("(see https://example.org/page)")).toBe("https://example.org/page");
    expect(firstLink("https://en.wikipedia.org/wiki/Foo_(bar), ok")).toBe("https://en.wikipedia.org/wiki/Foo_(bar)");
    expect(firstLink("Look: https://example.org/!?")).toBe("https://example.org/");
    expect(firstLink('"https://example.org/q"')).toBe("https://example.org/q");
  });

  it("links only http and https", () => {
    for (const text of ["javascript:alert(1)", "ftp://example.org", "file:///etc/passwd", "example.org", "mailto:a@b.c"]) {
      expect(firstLink(text), text).toBeNull();
    }
    expect(firstLink("HTTPS://Example.ORG/Path")).toBe("https://example.org/Path");
  });

  it("makes plain cards from the host name", () => {
    expect(plainCard("https://www.example.org/a")).toEqual({ url: "https://www.example.org/a", site: "example.org" });
    expect(cardSite({ url: "https://news.example.org/x" })).toBe("news.example.org");
    expect(cardSite({ url: "https://x.org/", site: "X News" })).toBe("x.org · X News");
    expect(cardSite({ url: "https://www.x.org/", site: "X.org" })).toBe("x.org");
    // A page or sender cannot hide where the link goes.
    expect(cardSite({ url: "https://evil.example/login", site: "bank.example" })).toBe("evil.example · bank.example");
  });
});

describe("link card wire format", () => {
  it("keeps the same limits as the server", () => {
    expect([LINK_URL_MAX, LINK_TITLE_MAX, LINK_DESCRIPTION_MAX, LINK_SITE_MAX]).toEqual([
      server.LINK_URL_MAX,
      server.LINK_TITLE_MAX,
      server.LINK_DESCRIPTION_MAX,
      server.LINK_SITE_MAX,
    ]);
  });

  it("accepts web links with short text and a small inline picture", () => {
    expect(parseLinkCard({ url: "https://example.org", title: " Hi ", site: "Ex", image: PNG })).toEqual({
      url: "https://example.org/",
      title: "Hi",
      site: "Ex",
      image: PNG,
    });
    expect(parseLinkCard({ url: "http://example.org/x" })).toEqual({ url: "http://example.org/x" });
  });

  it("refuses unsafe links, long or odd text and other pictures", () => {
    const bad = [
      { url: "javascript:alert(1)" },
      { url: "data:text/html,<b>x</b>" },
      { url: "not a url" },
      { url: `https://example.org/${"a".repeat(LINK_URL_MAX)}` },
      { url: "https://example.org", title: "x".repeat(LINK_TITLE_MAX + 1) },
      { url: "https://example.org", description: "x".repeat(LINK_DESCRIPTION_MAX + 1) },
      { url: "https://example.org", site: "x".repeat(LINK_SITE_MAX + 1) },
      { url: "https://example.org", title: "line\nbreak" },
      { url: "https://example.org", title: "" },
      { url: "https://example.org", title: 5 },
      { url: "https://example.org", image: "https://example.org/a.png" },
      { url: "https://example.org", image: "data:image/svg+xml;base64,PHN2Zz4=" },
      { url: "https://example.org", image: `data:image/png;base64,${"A".repeat(LINK_IMAGE_MAX)}` },
      "https://example.org",
      null,
    ];
    for (const card of bad) expect(parseLinkCard(card), JSON.stringify(card).slice(0, 80)).toBeNull();
  });

  it("validates the card on msg and group-msg frames", () => {
    const base: MessageFrame = {
      v: 1, kind: "msg", room: "ABC234", sender: "alice", id: "m1", ts: 1, conversationId: "c", seq: 1,
      text: "https://example.org", link: { url: "https://example.org/", title: "Ex" },
    };
    expect((decodeFrame(encodeFrame(base)) as MessageFrame).link).toEqual({ url: "https://example.org/", title: "Ex" });
    expect(decodeFrame(encodeFrame({ ...base, link: { url: "javascript:alert(1)" } }))).toBeNull();
    const group = { ...base, kind: "group-msg", via: "alice", relaySeq: 1 };
    expect(decodeFrame(JSON.stringify(group))).toMatchObject({ link: { url: "https://example.org/" } });
    expect(decodeFrame(JSON.stringify({ ...group, link: { url: "https://x.org", image: "javascript:x" } }))).toBeNull();
  });
});

describe("fetching a card", () => {
  const ok = (card: object) => (async () => new Response(JSON.stringify({ ok: true, card }), { status: 200 })) as typeof fetch;

  it("uses the server's preview, shrinks its picture and keeps the link as written", async () => {
    let sent: { url: string; init?: RequestInit } | undefined;
    const fetcher = (async (url: string, init?: RequestInit) => {
      sent = { url, init };
      return new Response(JSON.stringify({ ok: true, card: { url: "https://example.org/after-redirect", title: "Title", description: "D", site: "Example", image: PNG } }));
    }) as unknown as typeof fetch;
    const card = await fetchLinkCard("https://example.org/a", { fetch: fetcher, encode: async () => WEBP });
    expect(card).toEqual({ url: "https://example.org/a", title: "Title", description: "D", site: "Example", image: WEBP });
    expect(sent?.url).toBe("/link-preview");
    expect(sent?.init?.method).toBe("POST");
    expect(JSON.parse(String(sent?.init?.body))).toEqual({ url: "https://example.org/a" });
  });

  it("falls back to the plain card when the preview is off, fails or is malformed", async () => {
    const plain = { url: "https://www.example.org/a", site: "example.org" };
    const off = (async () => new Response(JSON.stringify({ ok: false, reason: "off" }), { status: 200 })) as typeof fetch;
    const missing = (async () => new Response("not found", { status: 404 })) as typeof fetch;
    const down = (async () => { throw new TypeError("network"); }) as typeof fetch;
    const html = (async () => new Response("<html>", { status: 200 })) as typeof fetch;
    for (const fetcher of [off, missing, down, html, ok({ url: "https://www.example.org/a", title: "bad\u0000" })]) {
      expect(await fetchLinkCard("https://www.example.org/a", { fetch: fetcher })).toEqual(plain);
    }
  });

  it("drops a picture it cannot shrink, and stops when cancelled", async () => {
    const card = await fetchLinkCard("https://example.org/", { fetch: ok({ url: "https://example.org/", title: "T", image: PNG }), encode: async () => null });
    expect(card).toEqual({ url: "https://example.org/", title: "T", site: "example.org" });
    const controller = new AbortController();
    const hanging = ((_u: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))) as unknown as typeof fetch;
    const pending = fetchLinkCard("https://example.org/", { fetch: hanging, signal: controller.signal });
    controller.abort();
    expect(await pending).toEqual({ url: "https://example.org/", site: "example.org" });
  });
});

describe("card pictures", () => {
  function fakeCanvas(result: (type: string, width: number) => string) {
    const sizes: number[][] = [];
    const make = (): StickerCanvas => {
      const canvas: StickerCanvas = {
        width: 0,
        height: 0,
        getContext: () => ({ fillStyle: "", fillRect: () => {}, clearRect: () => {}, drawImage: () => {} }),
        toDataURL: (type) => {
          sizes.push([canvas.width, canvas.height]);
          return result(type, canvas.width);
        },
      };
      return canvas;
    };
    return { make, sizes };
  }
  const decode = (width: number, height: number) => async () => ({ width, height, source: {} as CanvasImageSource });

  it("keeps the shape, at most 400 px on the long side, WebP first", async () => {
    const c = fakeCanvas((type) => (type === "image/webp" ? WEBP : PNG));
    expect(await makeCardImage(PNG, { decode: decode(1200, 630), canvas: c.make })).toBe(WEBP);
    expect(c.sizes[0]).toEqual([400, 210]);
  });

  it("falls back to JPEG, shrinks until it fits, and gives up on tiny or unreadable pictures", async () => {
    const big = `data:image/jpeg;base64,${"A".repeat(LINK_IMAGE_MAX)}`;
    const c = fakeCanvas((type, width) => (type === "image/webp" ? "data:image/png;base64,AA" : width > 240 ? big : "data:image/jpeg;base64,BBBB"));
    expect(await makeCardImage(PNG, { decode: decode(800, 800), canvas: c.make })).toBe("data:image/jpeg;base64,BBBB");
    expect(c.sizes.at(-1)).toEqual([240, 240]);
    expect(await makeCardImage(PNG, { decode: decode(10, 10), canvas: c.make })).toBeNull();
    expect(await makeCardImage(PNG, { decode: async () => { throw new Error("x"); }, canvas: c.make })).toBeNull();
    expect(await makeCardImage("not a data url", { decode: decode(100, 100), canvas: c.make })).toBeNull();
  });
});

describe("link messages", () => {
  it("delivers the card with the text, including after waiting offline", async () => {
    const alice: Profile = { id: "alice", nick: "Alice", avatar: "", createdAt: 0, updatedAt: 0 };
    const bob: Profile = { id: "bob", nick: "Bob", avatar: "", createdAt: 0, updatedAt: 0 };
    let up = true;
    let a!: Messenger;
    let b!: Messenger;
    a = new Messenger({
      storage: new MemoryChatStorage(), profile: alice, room: "ABC234",
      transport: { isOpen: (p) => up && p === "pB", send: (p, d) => { if (!up || p !== "pB") return false; b.receive("pA", d); return true; } },
    });
    b = new Messenger({
      storage: new MemoryChatStorage(), profile: bob, room: "ABC234",
      transport: { isOpen: (p) => up && p === "pA", send: (p, d) => { if (!up || p !== "pA") return false; a.receive("pB", d); return true; } },
    });
    a.announce("pB");
    b.announce("pA");
    const conv = conversationIdFor("alice", "bob");
    await a.openDirect("bob", "Bob");
    const waitFor = async (p: () => boolean) => { for (let i = 0; i < 500 && !p(); i++) await new Promise((r) => setTimeout(r, 2)); };
    const link = { url: "https://example.org/", title: "Example", site: "example.org", image: PNG };
    const sent = await a.sendText(conv, "look https://example.org/", { link });
    await waitFor(() => b.getMessages(conv).length === 1);
    expect(b.getMessages(conv)[0]).toMatchObject({ id: sent.id, text: "look https://example.org/", link });
    expect(b.getConversation(conv)?.lastPreview).toBe("look https://example.org/");

    up = false;
    a.handlePeerClose("pB");
    const later = await a.sendText(conv, "and https://x.test/", { link: { url: "https://x.test/", site: "x.test" } });
    expect(later.state).toBe("queued");
    up = true;
    a.announce("pB");
    b.announce("pA");
    await waitFor(() => b.getMessages(conv).length === 2);
    expect(b.getMessages(conv)[1]?.link).toEqual({ url: "https://x.test/", site: "x.test" });
    await expect(a.sendText(conv, "bad", { link: { url: "javascript:alert(1)" } })).rejects.toThrow("invalid link card");
  });
});
