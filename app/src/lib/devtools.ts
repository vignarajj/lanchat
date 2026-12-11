// Small conversions developers usually paste into a website. Here they run in
// the page: nothing is sent or stored.

export type ToolId = "json" | "minify" | "jwt" | "b64enc" | "b64dec" | "urlenc" | "urldec" | "time";

export interface Tool {
  id: ToolId;
  label: string;
  /** The language of the result, for a code block. */
  lang: string;
}

export const TOOLS: readonly Tool[] = [
  { id: "json", label: "Format JSON", lang: "json" },
  { id: "minify", label: "Minify JSON", lang: "json" },
  { id: "jwt", label: "Decode JWT", lang: "" },
  { id: "b64enc", label: "Base64 encode", lang: "" },
  { id: "b64dec", label: "Base64 decode", lang: "" },
  { id: "urlenc", label: "URL encode", lang: "" },
  { id: "urldec", label: "URL decode", lang: "" },
  { id: "time", label: "Convert time", lang: "" },
];

export type ToolResult = { ok: true; output: string } | { ok: false; error: string };

const done = (output: string): ToolResult => ({ ok: true, output });
const failed = (error: string): ToolResult => ({ ok: false, error });

function json(input: string, indent: number): ToolResult {
  try {
    return done(JSON.stringify(JSON.parse(input), null, indent));
  } catch (error) {
    return failed(`Not valid JSON: ${error instanceof Error ? error.message : "could not read it"}`);
  }
}

function toBase64(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Either alphabet, with or without padding. Throws if it is not UTF-8 text. */
function fromBase64(text: string): string {
  const standard = text.replace(/\s+/g, "").replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(standard);
  return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

const when = (date: Date) => `${date.toISOString()} (UTC)\n${date.toString()}`;

function jwt(input: string): ToolResult {
  const parts = input.replace(/^Bearer\s+/i, "").split(".");
  if (parts.length !== 3) return failed("A JWT has three parts separated by dots.");
  try {
    const header = JSON.parse(fromBase64(parts[0]!)) as object;
    const payload = JSON.parse(fromBase64(parts[1]!)) as Record<string, unknown>;
    const lines = ["Signature not checked.", "", "Header", JSON.stringify(header, null, 2), "", "Payload", JSON.stringify(payload, null, 2)];
    for (const [key, label] of [["iat", "Issued"], ["nbf", "Not before"], ["exp", "Expires"]] as const) {
      const value = payload[key];
      const date = typeof value === "number" ? new Date(value * 1000) : null;
      if (date && !Number.isNaN(date.getTime())) lines.push("", `${label}: ${date.toISOString()}`);
    }
    return done(lines.join("\n"));
  } catch {
    return failed("That does not decode as a JWT.");
  }
}

/** A Unix time (seconds or milliseconds) to a date, or a date to a Unix time. */
function time(input: string): ToolResult {
  if (/^-?\d+(?:\.\d+)?$/.test(input)) {
    const value = Number(input);
    // Seconds stay below this until the year 5138.
    const date = new Date(Math.abs(value) < 1e11 ? value * 1000 : value);
    return Number.isNaN(date.getTime()) ? failed("That number is out of range.") : done(when(date));
  }
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return failed("Enter a Unix time, or a date such as 2026-01-31T12:00:00Z.");
  return done(`${Math.floor(date.getTime() / 1000)} seconds\n${date.getTime()} milliseconds\n${when(date)}`);
}

export function runTool(id: ToolId, raw: string): ToolResult {
  const input = raw.trim();
  if (input === "") return failed("Enter something to convert.");
  switch (id) {
    case "json":
      return json(input, 2);
    case "minify":
      return json(input, 0);
    case "jwt":
      return jwt(input);
    case "b64enc":
      return done(toBase64(raw));
    case "b64dec":
      try {
        return done(fromBase64(input));
      } catch {
        return failed("That is not Base64 text.");
      }
    case "urlenc":
      try {
        return done(encodeURIComponent(raw));
      } catch {
        return failed("That text cannot be put in an address.");
      }
    case "urldec":
      try {
        return done(decodeURIComponent(input));
      } catch {
        return failed("That has a % sequence that does not decode.");
      }
    case "time":
      return time(input);
  }
}

/** The result as a message: a fenced block, unless it holds a fence itself. */
export function asCodeBlock(output: string, lang: string): string {
  return /^ {0,3}```/m.test(output) ? output : `\`\`\`${lang}\n${output}\n\`\`\``;
}
