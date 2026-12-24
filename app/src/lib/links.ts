// Links in messages (0.5). Only on request, the sender's browser asks this server for a
// preview of the first link in a message and attaches the result as a card.
// Without a preview (no internet, switched off, a private address, a slow
// site) the card is plain: the site name and the link. Receivers draw the
// card from the message alone and never contact the site.

import { LINK_IMAGE_MAX, parseLinkCard, type LinkCard } from "./wire.ts";
import type { StickerCanvas, StickerEncodeOptions } from "./stickers.ts";

/** Where the server answers preview requests (server/src/link-preview.ts). */
export const LINK_PREVIEW_PATH = "/link-preview";
/** How long the sender's browser waits for a preview. */
export const LINK_PREVIEW_WAIT_MS = 8000;

// http(s) links up to the first space or angle bracket. Trailing
// punctuation that usually ends a sentence is trimmed afterwards.
const URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`]+/gi;
const TRAILING = /[.,;:!?'"’”)\]}>]+$/;

function trimLink(raw: string): string {
  let link = raw;
  while (TRAILING.test(link)) {
    const last = link.at(-1)!;
    // Keep a closing bracket that matches an opening one inside the link,
    // as in https://en.wikipedia.org/wiki/Foo_(bar).
    if (last === ")" && (link.match(/\(/g)?.length ?? 0) >= (link.match(/\)/g)?.length ?? 0)) break;
    link = link.slice(0, -1);
  }
  return link;
}

function usable(link: string): boolean {
  try {
    const url = new URL(link);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname.length > 0 && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** A piece of message text: plain, or a link to open. */
export type TextPart = { text: string } | { text: string; href: string };

/** Split text into plain parts and http(s) links, in order. */
export function linkify(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let index = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const link = trimLink(match[0]);
    if (!usable(link)) continue;
    const start = match.index!;
    if (start > index) parts.push({ text: text.slice(index, start) });
    parts.push({ text: link, href: new URL(link).href });
    index = start + link.length;
  }
  if (index < text.length) parts.push({ text: text.slice(index) });
  return parts;
}

/** The first http(s) link in a message, or null. */
export function firstLink(text: string): string | null {
  for (const part of linkify(text)) if ("href" in part) return part.href;
  return null;
}

/** The card shown when no preview is available: site name and link. */
export function plainCard(link: string): LinkCard {
  const url = new URL(link);
  return { url: url.href, site: url.hostname.replace(/^www\./, "") };
}

/**
 * Site label for a card. It always starts with the link's real host name,
 * because `site` comes from the page (or the sender) and could claim to be
 * anyone. A different site name follows the host.
 */
export function cardSite(card: LinkCard): string {
  let host: string;
  try {
    host = new URL(card.url).hostname.replace(/^www\./, "");
  } catch {
    return card.url;
  }
  const name = card.site?.trim();
  return name && name.toLowerCase() !== host.toLowerCase() ? `${host} · ${name}` : host;
}

const SIZES = [400, 320, 240, 160];
const QUALITIES = [0.8, 0.66, 0.52, 0.4];
const CARD_IMAGE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

function dataUrlToBlob(dataUrl: string): Blob {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,(.*)$/i.exec(dataUrl);
  if (!match) throw new Error("not an image");
  const bytes = Uint8Array.from(atob(match[2]!), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: match[1]!.toLowerCase() });
}

/**
 * Shrink a page's picture to a card thumbnail: at most 400 px on its long
 * side, WebP or JPEG, within LINK_IMAGE_MAX characters. Null when it can't.
 */
export async function makeCardImage(dataUrl: string, options: StickerEncodeOptions = {}): Promise<string | null> {
  const decode =
    options.decode ??
    (async (blob: Blob) => {
      const bitmap = await createImageBitmap(blob);
      return { width: bitmap.width, height: bitmap.height, source: bitmap, close: () => bitmap.close() };
    });
  const makeCanvas = options.canvas ?? (() => document.createElement("canvas") as unknown as StickerCanvas);
  let image;
  try {
    image = await decode(dataUrlToBlob(dataUrl));
  } catch {
    return null;
  }
  try {
    if (image.width < 16 || image.height < 16) return null;
    for (const target of SIZES) {
      const scale = Math.min(1, target / Math.max(image.width, image.height));
      const width = Math.max(1, Math.round(image.width * scale));
      const height = Math.max(1, Math.round(image.height * scale));
      const canvas = makeCanvas();
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      for (const quality of QUALITIES) {
        // White first: JPEG has no transparency, and WebP keeps it anyway.
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(image.source, 0, 0, image.width, image.height, 0, 0, width, height);
        for (const type of ["image/webp", "image/jpeg"]) {
          const data = canvas.toDataURL(type, quality);
          if (data.startsWith(`data:${type}`) && data.length <= LINK_IMAGE_MAX && CARD_IMAGE.test(data)) return data;
        }
      }
    }
    return null;
  } finally {
    image.close?.();
  }
}

export interface FetchCardOptions {
  fetch?: typeof fetch;
  signal?: AbortSignal;
  encode?: (dataUrl: string) => Promise<string | null>;
}

/**
 * The card for a link: a preview from this server when it can make one,
 * otherwise the plain card. Never throws.
 */
export async function fetchLinkCard(link: string, options: FetchCardOptions = {}): Promise<LinkCard> {
  const plain = plainCard(link);
  if (!usable(link) || options.signal?.aborted) return plain;
  const requestUrl = new URL(plain.url);
  requestUrl.hash = "";
  const doFetch = options.fetch ?? fetch;
  // One signal for the wait limit and the caller's cancel (AbortSignal.any
  // is too new for some phones still in use).
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LINK_PREVIEW_WAIT_MS);
  const cancel = (): void => controller.abort();
  options.signal?.addEventListener("abort", cancel, { once: true });
  if (options.signal?.aborted) controller.abort();
  const signal = controller.signal;
  try {
    const res = await doFetch(LINK_PREVIEW_PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: requestUrl.href }),
      signal,
      credentials: "same-origin",
    });
    if (!res.ok) return plain;
    const body = (await res.json()) as { ok?: boolean; card?: Record<string, unknown> };
    if (!body.ok || !body.card) return plain;
    const { image, ...rest } = body.card;
    // The card keeps the link the person wrote, whatever the site redirected to.
    const card = parseLinkCard({ ...rest, url: plain.url });
    if (!card) return plain;
    if (!card.site) card.site = plain.site;
    if (typeof image === "string" && image.startsWith("data:image/")) {
      const small = await (options.encode ?? makeCardImage)(image).catch(() => null);
      if (small) card.image = small;
    }
    return card;
  } catch {
    return plain;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", cancel);
  }
}
