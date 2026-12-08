// Link previews (0.5). When a person writes a message with a link, their
// browser asks this server for the page's title, description and picture.
// The sender attaches the result to the message, so the people who receive
// it never contact the site. This is the one place the server reaches the
// internet; the operator switches it off with LINK_PREVIEWS=off.
//
// Guards:
// - only http and https on the default ports, no credentials in the URL;
// - every address a host name resolves to must be public, and the request
//   connects to the address that was checked (no DNS rebinding); private,
//   loopback, link-local and reserved ranges are refused, also on redirect;
// - at most 3 redirects, a 6 s deadline per preview, 512 KiB of page and
//   1 MiB of picture, read through a cap that also bounds decompression;
// - per-address rate limit, a cap on previews in flight, and a short cache.

import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import type { Readable } from "node:stream";

export const LINK_PREVIEW_PATH = "/link-preview";

/** A preview card as the server returns it. `image` is a data: URL. */
export interface LinkPreviewCard {
  url: string;
  title?: string;
  description?: string;
  site?: string;
  image?: string;
}

export const LINK_URL_MAX = 2048;
export const LINK_TITLE_MAX = 200;
export const LINK_DESCRIPTION_MAX = 300;
export const LINK_SITE_MAX = 80;
const PAGE_MAX_BYTES = 512 * 1024;
const IMAGE_MAX_BYTES = 1024 * 1024;
const REDIRECTS_MAX = 3;
const BODY_MAX_BYTES = 4096;
const USER_AGENT = "Mozilla/5.0 (compatible; LANChat-LinkPreview/0.5)";
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const PAGE_TYPES = ["text/html", "application/xhtml+xml"];

/**
 * Ranges no preview may reach: private, loopback, link-local, reserved.
 * Two lists: Node matches IPv4 addresses against IPv4-mapped IPv6 rules,
 * so one list holding ::ffff:0:0/96 would block every IPv4 address.
 */
const BLOCKED_V4 = new BlockList();
const BLOCKED_V6 = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) BLOCKED_V4.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [
  ["::", 128], ["::1", 128], ["::ffff:0:0", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64],
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) BLOCKED_V6.addSubnet(net, prefix, "ipv6");

/** True for an address on the public internet. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !BLOCKED_V4.check(address, "ipv4");
  // IPv6 forms that embed an IPv4 address are blocked as whole ranges.
  if (family === 6) return !BLOCKED_V6.check(address, "ipv6");
  return false;
}

export class PreviewError extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = "PreviewError";
  }
}

/**
 * Parses and checks a link a person wrote; throws PreviewError. Only the
 * default port is allowed unless `anyPort` is set (tests serve on others).
 */
export function checkLinkUrl(raw: string, anyPort = false): URL {
  if (raw.length === 0 || raw.length > LINK_URL_MAX) throw new PreviewError("bad-url");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new PreviewError("bad-url");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new PreviewError("bad-url");
  if (url.username || url.password) throw new PreviewError("bad-url");
  if (url.port !== "" && !anyPort) throw new PreviewError("port");
  return url;
}

// --- HTML metadata --------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[body.toLowerCase()] ?? whole;
  });
}

function clean(text: string | undefined, max: number): string | undefined {
  if (text === undefined) return undefined;
  // Drop control characters, collapse whitespace, cap by characters.
  // eslint-disable-next-line no-control-regex
  const flat = decodeEntities(text).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!flat) return undefined;
  const chars = [...flat];
  return chars.length <= max ? flat : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
}

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of tag.matchAll(/([^\s=/<>"']+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    out[match[1]!.toLowerCase()] = match[3] ?? match[4] ?? match[5] ?? "";
  }
  return out;
}

export interface PageMeta {
  title?: string;
  description?: string;
  site?: string;
  image?: string;
}

/** Title, description, site name and picture URL from a page's HTML. */
export function parsePageMeta(html: string, pageUrl: URL): PageMeta {
  const meta = new Map<string, string>();
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = attributes(match[0]);
    const key = (attrs["property"] ?? attrs["name"] ?? "").toLowerCase();
    const content = attrs["content"];
    if (key && content !== undefined && !meta.has(key)) meta.set(key, content);
  }
  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const imageRaw = meta.get("og:image") ?? meta.get("og:image:url") ?? meta.get("og:image:secure_url") ?? meta.get("twitter:image");
  let image: string | undefined;
  if (imageRaw) {
    try {
      const resolved = new URL(decodeEntities(imageRaw).trim(), pageUrl);
      if (resolved.protocol === "http:" || resolved.protocol === "https:") image = resolved.href;
    } catch {
      image = undefined;
    }
  }
  const result: PageMeta = {};
  const title = clean(meta.get("og:title") ?? meta.get("twitter:title") ?? titleTag, LINK_TITLE_MAX);
  const description = clean(meta.get("og:description") ?? meta.get("description") ?? meta.get("twitter:description"), LINK_DESCRIPTION_MAX);
  const site = clean(meta.get("og:site_name"), LINK_SITE_MAX);
  if (title) result.title = title;
  if (description) result.description = description;
  if (site) result.site = site;
  if (image) result.image = image;
  return result;
}

function charsetOf(contentType: string, head: Buffer): string {
  const fromHeader = /charset\s*=\s*"?([\w.:-]+)/i.exec(contentType)?.[1];
  if (fromHeader) return fromHeader;
  const sniff = head.subarray(0, 2048).toString("latin1");
  return /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(sniff)?.[1] ?? "utf-8";
}

function decodePage(body: Buffer, contentType: string): string {
  try {
    return new TextDecoder(charsetOf(contentType, body)).decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
}

// --- Fetching ---------------------------------------------------------------

type AddressCheck = (address: string) => boolean;

/**
 * DNS lookup that refuses a host when any of its addresses fails the check.
 * The socket connects to the address returned here, so the address that
 * was checked is the one used.
 */
function pinnedLookup(allow: AddressCheck) {
  return (
    hostname: string,
    options: { all?: boolean; family?: number | string },
    callback: (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
  ): void => {
    dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
      if (error) return callback(error, "", 0);
      if (addresses.length === 0 || addresses.some((a) => !allow(a.address))) {
        const blocked = Object.assign(new Error("blocked address"), { code: "EBLOCKED" }) as NodeJS.ErrnoException;
        return callback(blocked, "", 0);
      }
      if (options.all) return callback(null, addresses);
      const first = addresses[0]!;
      callback(null, first.address, first.family);
    });
  };
}

interface Fetched {
  url: URL;
  contentType: string;
  body: Buffer;
}

function decoded(res: IncomingMessage): Readable {
  const encoding = String(res.headers["content-encoding"] ?? "").trim().toLowerCase();
  if (encoding === "gzip" || encoding === "x-gzip") return res.pipe(createGunzip());
  if (encoding === "deflate") return res.pipe(createInflate());
  if (encoding === "br") return res.pipe(createBrotliDecompress());
  return res;
}

async function fetchCapped(
  start: URL,
  accept: readonly string[],
  maxBytes: number,
  truncate: boolean,
  allow: AddressCheck,
  deadline: number,
  anyPort: boolean,
): Promise<Fetched> {
  let url = start;
  for (let hop = 0; hop <= REDIRECTS_MAX; hop++) {
    url = checkLinkUrl(url.href, anyPort);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host) && !allow(host)) throw new PreviewError("blocked");
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new PreviewError("timeout");
    const result = await new Promise<Fetched | URL>((resolve, reject) => {
      let settled = false;
      const settle = (outcome: Fetched | URL | PreviewError): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (outcome instanceof PreviewError) reject(outcome);
        else resolve(outcome);
      };
      const send = url.protocol === "https:" ? httpsRequest : httpRequest;
      const req = send(
        url,
        {
          method: "GET",
          lookup: pinnedLookup(allow) as never,
          headers: {
            "user-agent": USER_AGENT,
            accept: `${accept.join(", ")};q=1, */*;q=0.1`,
            "accept-encoding": "gzip, deflate, br",
            "accept-language": "en",
          },
        },
        (res) => {
          res.on("error", () => settle(new PreviewError("read")));
          res.on("aborted", () => settle(new PreviewError("read")));
          const status = res.statusCode ?? 0;
          if (status >= 300 && status < 400 && res.headers.location) {
            res.resume();
            try {
              settle(new URL(res.headers.location, url));
            } catch {
              settle(new PreviewError("bad-redirect"));
            }
            return;
          }
          if (status !== 200) {
            res.resume();
            settle(new PreviewError(`status-${status}`));
            return;
          }
          const contentType = String(res.headers["content-type"] ?? "").toLowerCase();
          if (!accept.includes(contentType.split(";")[0]!.trim())) {
            res.resume();
            settle(new PreviewError("content-type"));
            return;
          }
          const declared = Number(res.headers["content-length"]);
          if (!truncate && Number.isFinite(declared) && declared > maxBytes) {
            res.resume();
            settle(new PreviewError("too-large"));
            return;
          }
          // The cap counts decoded bytes, so a compressed bomb stops early.
          const stream = decoded(res);
          const chunks: Buffer[] = [];
          let size = 0;
          const done = (): void => settle({ url, contentType, body: Buffer.concat(chunks).subarray(0, maxBytes) });
          stream.on("data", (chunk: Buffer) => {
            if (settled) return;
            chunks.push(chunk);
            size += chunk.length;
            if (size > maxBytes) {
              if (truncate) done();
              else settle(new PreviewError("too-large"));
              req.destroy();
            }
          });
          stream.on("end", done);
          stream.on("error", () => settle(new PreviewError("read")));
        },
      );
      // One deadline for the whole preview, however slowly bytes arrive.
      const timer = setTimeout(() => {
        settle(new PreviewError("timeout"));
        req.destroy();
      }, remaining);
      req.on("error", (error: NodeJS.ErrnoException) => {
        settle(new PreviewError(error.code === "EBLOCKED" ? "blocked" : "unreachable"));
      });
      req.end();
    });
    if (result instanceof URL) {
      url = result;
      continue;
    }
    return result;
  }
  throw new PreviewError("redirects");
}

// --- Service ----------------------------------------------------------------

export interface LinkPreviewOptions {
  enabled: boolean;
  /** Address policy; tests allow loopback to reach a local page. */
  allowAddress?: AddressCheck;
  /** Allow ports other than 80/443 (tests only). */
  anyPort?: boolean;
  timeoutMs?: number;
  /** Previews per client address per minute. */
  perMinute?: number;
  /** Previews fetched at the same time, across all clients. */
  maxInFlight?: number;
  cacheMs?: number;
  cacheSize?: number;
  /** Browser requests must come from this server's own pages. */
  originAllowed?: (req: IncomingMessage) => boolean;
  now?: () => number;
}

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
} as const;

/** No Origin header (not a browser page), or the page is this server's. */
export function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

export class LinkPreviewer {
  readonly enabled: boolean;
  private readonly allow: AddressCheck;
  private readonly anyPort: boolean;
  private readonly timeoutMs: number;
  private readonly perMinute: number;
  private readonly maxInFlight: number;
  private readonly cacheMs: number;
  private readonly cacheSize: number;
  private readonly now: () => number;
  private readonly originAllowed: (req: IncomingMessage) => boolean;
  private inFlight = 0;
  private readonly recent = new Map<string, number[]>();
  private readonly cache = new Map<string, { at: number; card: LinkPreviewCard }>();

  constructor(options: LinkPreviewOptions) {
    this.enabled = options.enabled;
    this.allow = options.allowAddress ?? isPublicAddress;
    this.anyPort = options.anyPort ?? false;
    this.timeoutMs = options.timeoutMs ?? 6000;
    this.perMinute = options.perMinute ?? 30;
    this.maxInFlight = options.maxInFlight ?? 4;
    this.cacheMs = options.cacheMs ?? 10 * 60 * 1000;
    this.cacheSize = options.cacheSize ?? 200;
    this.now = options.now ?? Date.now;
    this.originAllowed = options.originAllowed ?? sameOrigin;
  }

  /** Fetches a card for a link; throws PreviewError. */
  async preview(raw: string): Promise<LinkPreviewCard> {
    const url = checkLinkUrl(raw, this.anyPort);
    const key = url.href;
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < this.cacheMs) return hit.card;
    const deadline = Date.now() + this.timeoutMs;
    const page = await fetchCapped(url, PAGE_TYPES, PAGE_MAX_BYTES, true, this.allow, deadline, this.anyPort);
    const meta = parsePageMeta(decodePage(page.body, page.contentType), page.url);
    const card: LinkPreviewCard = { url: url.href, site: meta.site ?? url.hostname.replace(/^www\./, "") };
    if (meta.title) card.title = meta.title;
    if (meta.description) card.description = meta.description;
    if (meta.image) {
      try {
        const image = await fetchCapped(new URL(meta.image), IMAGE_TYPES, IMAGE_MAX_BYTES, false, this.allow, deadline, this.anyPort);
        card.image = `data:${image.contentType.split(";")[0]!.trim()};base64,${image.body.toString("base64")}`;
      } catch {
        // The card is still useful without its picture.
      }
    }
    this.cache.delete(key);
    this.cache.set(key, { at: this.now(), card });
    while (this.cache.size > this.cacheSize) this.cache.delete(this.cache.keys().next().value!);
    return card;
  }

  private limited(address: string): boolean {
    const now = this.now();
    const times = (this.recent.get(address) ?? []).filter((t) => now - t < 60_000);
    if (times.length >= this.perMinute) {
      this.recent.set(address, times);
      return true;
    }
    times.push(now);
    this.recent.set(address, times);
    if (this.recent.size > 1000) {
      for (const [key, list] of this.recent) if (list.every((t) => now - t >= 60_000)) this.recent.delete(key);
    }
    return false;
  }

  private reply(res: ServerResponse, status: number, body: object): void {
    res.writeHead(status, { ...SECURITY_HEADERS, "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  }

  /**
   * HTTP handler for POST /link-preview with a JSON body `{ "url": … }`.
   * A link that gets no preview (switched off, refused, rate-limited, busy,
   * unreachable) is an expected answer: 200 with `{ ok: false, reason }`,
   * so the browser logs nothing. Error statuses are for malformed requests.
   */
  handle(req: IncomingMessage, res: ServerResponse): void {
    if (!this.enabled) return this.reply(res, 200, { ok: false, reason: "off" });
    if (req.method !== "POST") return this.reply(res, 405, { ok: false, reason: "method" });
    if (!this.originAllowed(req)) return this.reply(res, 403, { ok: false, reason: "origin" });
    if (!String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
      return this.reply(res, 415, { ok: false, reason: "content-type" });
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let tooBig = false;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > BODY_MAX_BYTES) tooBig = true;
      else chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooBig) return this.reply(res, 413, { ok: false, reason: "too-large" });
      let raw: unknown;
      try {
        raw = (JSON.parse(Buffer.concat(chunks).toString("utf8")) as { url?: unknown }).url;
      } catch {
        raw = undefined;
      }
      if (typeof raw !== "string") return this.reply(res, 400, { ok: false, reason: "bad-url" });
      try {
        checkLinkUrl(raw, this.anyPort);
      } catch (error) {
        return this.reply(res, 200, { ok: false, reason: (error as PreviewError).reason });
      }
      if (this.limited(req.socket.remoteAddress ?? "unknown")) return this.reply(res, 200, { ok: false, reason: "rate" });
      if (this.inFlight >= this.maxInFlight) return this.reply(res, 200, { ok: false, reason: "busy" });
      this.inFlight++;
      this.preview(raw)
        .then((card) => this.reply(res, 200, { ok: true, card }))
        .catch((error: unknown) => this.reply(res, 200, { ok: false, reason: error instanceof PreviewError ? error.reason : "error" }))
        .finally(() => {
          this.inFlight--;
        });
    });
    req.on("error", () => res.destroy());
  }
}
