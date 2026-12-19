// Operator gate for bring-your-own-model AI assist (0.7, docs/history/ROADMAP_0.7.md).
//
// The person's browser calls the model directly, so the page's
// Content-Security-Policy must allow that origin in `connect-src`. The server
// never sees a draft, a key or an answer. `AI_ORIGINS` is the operator's
// allow-list: empty (the default) leaves the policy exactly as it was, and a
// list appends only those origins. Anything that could widen the policy by
// accident is refused when the server starts, not silently trimmed.

/** At most this many origins; the list rides in every HTML response header. */
export const AI_ORIGINS_MAX = 10;

export class AiOriginsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiOriginsError";
  }
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** True for the hosts a browser treats as secure over plain http. */
export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

function originOf(entry: string): string {
  if (entry.includes("*")) {
    throw new AiOriginsError(`AI_ORIGINS: "${entry}" has a wildcard; list each origin exactly`);
  }
  let url: URL;
  try {
    url = new URL(entry);
  } catch {
    throw new AiOriginsError(`AI_ORIGINS: "${entry}" is not a valid origin (expected scheme://host[:port])`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new AiOriginsError(`AI_ORIGINS: "${entry}" must start with http:// or https://`);
  }
  if (url.username || url.password) {
    throw new AiOriginsError(`AI_ORIGINS: "${entry}" must not contain a user name or password`);
  }
  if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash || /^https?:\/\/[^/]*$/.test(entry) === false) {
    throw new AiOriginsError(`AI_ORIGINS: "${entry}" must be an origin only, with no path, query or fragment`);
  }
  if (!url.hostname) {
    throw new AiOriginsError(`AI_ORIGINS: "${entry}" has no host`);
  }
  if (url.protocol === "http:" && !isLoopbackHost(url.hostname)) {
    // The page is HTTPS, and browsers block it from calling plain http
    // anywhere but loopback. Allowing it would only open a policy hole.
    throw new AiOriginsError(`AI_ORIGINS: "${entry}" is plain http on a non-local host; use https://`);
  }
  const origin = url.origin;
  // Belt and braces: whatever the URL parser accepted, only a plain origin
  // may reach a header value.
  if (!/^https?:\/\/[a-z0-9.\-[\]:]+$/.test(origin)) {
    throw new AiOriginsError(`AI_ORIGINS: "${entry}" is not a plain origin`);
  }
  return origin;
}

/**
 * Parses the `AI_ORIGINS` value into normalized origins. Undefined, empty or
 * blank means AI assist is off and returns an empty list. Throws
 * AiOriginsError on any bad or duplicate entry.
 */
export function parseAiOrigins(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === "") return [];
  const out: string[] = [];
  for (const piece of raw.split(",")) {
    const entry = piece.trim();
    if (entry === "") {
      throw new AiOriginsError("AI_ORIGINS: empty entry (stray comma?)");
    }
    const origin = originOf(entry);
    if (out.includes(origin)) {
      throw new AiOriginsError(`AI_ORIGINS: "${origin}" is listed twice`);
    }
    out.push(origin);
  }
  if (out.length > AI_ORIGINS_MAX) {
    throw new AiOriginsError(`AI_ORIGINS: ${out.length} origins; the limit is ${AI_ORIGINS_MAX}`);
  }
  return out;
}
