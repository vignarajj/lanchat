// Bring-your-own-model AI assist, settings side (0.7 phase B; see
// docs/ROADMAP_0.7.md). Pure logic with no DOM: where the model lives, which
// endpoints the operator allows, whether a target is Local or Cloud, and how
// the person's choices are stored.
//
// Storage rules (roadmap 3.2): one localStorage key of its own; the API key
// stays in this tab's memory unless the person ticks "Remember on this
// device"; nothing here is ever read by history export or the move-to-device
// QR, which build their payloads from the database only.

export type AiProvider = "ollama" | "openai";

export interface AiSettings {
  provider: AiProvider;
  /** Ollama: an origin. OpenAI-style: the API base, e.g. https://api.example.com/v1 */
  baseUrl: string;
  model: string;
  /** Keep the key in this browser's storage. Off by default. */
  remember: boolean;
}

export const AI_SETTINGS_KEY = "lanchat.ai.v1";
export const OLLAMA_DEFAULT_URL = "http://localhost:11434";
export const MODEL_NAME_MAX = 200;
export const KEY_MAX = 512;

export const DEFAULT_AI_SETTINGS: AiSettings = {
  provider: "ollama",
  baseUrl: OLLAMA_DEFAULT_URL,
  model: "",
  remember: false,
};

type KeyValueStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStore(): KeyValueStore | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK.has(hostname.toLowerCase());
}

export type BaseUrlCheck =
  | { ok: true; /** Normalized base URL, no trailing slash. */ url: string; origin: string; host: string }
  | { ok: false; error: string };

/** Validates what the person typed as the endpoint, for the chosen provider. */
export function checkBaseUrl(raw: string, provider: AiProvider): BaseUrlCheck {
  const text = raw.trim();
  if (text === "") return { ok: false, error: "Enter the address of the model server." };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, error: "That is not a web address. Start it with http:// or https://." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, error: "The address must start with http:// or https://." };
  }
  if (url.username || url.password) {
    return { ok: false, error: "Leave the user name and password out of the address; use the key field." };
  }
  if (url.search || url.hash) {
    return { ok: false, error: "The address cannot have a ? or # part." };
  }
  if (url.protocol === "http:" && !isLoopbackHost(url.hostname)) {
    return { ok: false, error: "Use https:// unless the model runs on this device (localhost)." };
  }
  const path = url.pathname.replace(/\/+$/, "");
  if (provider === "ollama" && path !== "") {
    return { ok: false, error: "For Ollama, enter only the address, like http://localhost:11434." };
  }
  return { ok: true, url: `${url.origin}${path}`, origin: url.origin, host: url.host };
}

/** Cleans the list the server reports in /health. Anything odd is dropped. */
export function sanitizeAiOrigins(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    try {
      const url = new URL(item);
      if ((url.protocol === "http:" || url.protocol === "https:") && url.origin === item && !out.includes(item)) {
        out.push(item);
      }
    } catch {
      // not an origin: ignore
    }
  }
  return out;
}

/**
 * Asks this server which model origins the operator allowed. An older server
 * has no such field, and any failure also means "none": AI stays off.
 */
export async function loadAiOrigins(fetchImpl: typeof fetch = fetch, healthUrl = "/health"): Promise<string[]> {
  try {
    const res = await fetchImpl(healthUrl, { cache: "no-store" });
    if (!res.ok) return [];
    const body = (await res.json()) as { aiOrigins?: unknown };
    return sanitizeAiOrigins(body.aiOrigins);
  } catch {
    return [];
  }
}

export type OriginGate = { allowed: true; origin: string } | { allowed: false; origin: string; reason: "off" | "not-listed" };

/** Whether the operator's list lets this page call the given endpoint. */
export function checkOriginAllowed(baseUrl: string, aiOrigins: readonly string[]): OriginGate {
  let origin: string;
  try {
    origin = new URL(baseUrl).origin;
  } catch {
    return { allowed: false, origin: baseUrl, reason: aiOrigins.length === 0 ? "off" : "not-listed" };
  }
  if (aiOrigins.length === 0) return { allowed: false, origin, reason: "off" };
  return aiOrigins.includes(origin) ? { allowed: true, origin } : { allowed: false, origin, reason: "not-listed" };
}

export interface AiTarget {
  /** Local: the text stays on this device. Cloud: it goes to `host`. */
  kind: "local" | "cloud";
  host: string;
  /** The badge text: "Local" or "Cloud · host". */
  label: string;
}

/**
 * Where a request's text really goes. A loopback endpoint is Local, except
 * that an Ollama model routed to Ollama's own cloud (it lists a remote host)
 * is Cloud, because the words leave the device. Any other host is Cloud.
 */
export function classifyTarget(baseUrl: string, remoteHost?: string): AiTarget {
  if (remoteHost) {
    const host = hostOf(remoteHost);
    return { kind: "cloud", host, label: `Cloud · ${host}` };
  }
  let host = "";
  try {
    host = new URL(baseUrl).host;
    if (isLoopbackHost(new URL(baseUrl).hostname)) return { kind: "local", host, label: "Local" };
  } catch {
    // fall through: an address we cannot read is treated as not local
  }
  return { kind: "cloud", host: host || baseUrl, label: `Cloud · ${host || baseUrl}` };
}

function hostOf(value: string): string {
  try {
    return new URL(value).host || value;
  } catch {
    return value;
  }
}

function sanitizeSettings(raw: unknown): AiSettings {
  if (typeof raw !== "object" || raw === null) return { ...DEFAULT_AI_SETTINGS };
  const r = raw as Record<string, unknown>;
  const provider: AiProvider = r["provider"] === "openai" ? "openai" : "ollama";
  const check = typeof r["baseUrl"] === "string" ? checkBaseUrl(r["baseUrl"], provider) : null;
  const baseUrl = check?.ok ? check.url : provider === "ollama" ? OLLAMA_DEFAULT_URL : "";
  const model = typeof r["model"] === "string" ? r["model"].trim().slice(0, MODEL_NAME_MAX) : "";
  return { provider, baseUrl, model, remember: r["remember"] === true };
}

/**
 * The person's AI settings and key. The key lives in memory for the tab; it
 * is written to storage only while `remember` is on, and removed as soon as
 * that is turned off or the settings are cleared.
 */
export class AiSettingsStore {
  private settings: AiSettings;
  private key = "";

  constructor(private readonly store: KeyValueStore | null = defaultStore()) {
    this.settings = { ...DEFAULT_AI_SETTINGS };
    try {
      const text = this.store?.getItem(AI_SETTINGS_KEY);
      if (text) {
        const parsed = JSON.parse(text) as Record<string, unknown>;
        this.settings = sanitizeSettings(parsed);
        if (this.settings.remember && typeof parsed["key"] === "string") this.key = parsed["key"].slice(0, KEY_MAX);
      }
    } catch {
      this.settings = { ...DEFAULT_AI_SETTINGS };
      this.key = "";
    }
  }

  get(): AiSettings {
    return { ...this.settings };
  }

  getKey(): string {
    return this.key;
  }

  hasKey(): boolean {
    return this.key !== "";
  }

  /** Applies a change and persists it. Returns false if storage refused. */
  update(patch: Partial<AiSettings> & { key?: string }): boolean {
    const { key, ...rest } = patch;
    this.settings = sanitizeSettings({ ...this.settings, ...rest });
    if (key !== undefined) this.key = key.trim().slice(0, KEY_MAX);
    return this.persist();
  }

  /** Forgets everything: settings, key, and the stored copy. */
  clear(): void {
    this.settings = { ...DEFAULT_AI_SETTINGS };
    this.key = "";
    try {
      this.store?.removeItem(AI_SETTINGS_KEY);
    } catch {
      // nothing more to do
    }
  }

  private persist(): boolean {
    try {
      const body: Record<string, unknown> = { ...this.settings };
      if (this.settings.remember && this.key !== "") body["key"] = this.key;
      this.store?.setItem(AI_SETTINGS_KEY, JSON.stringify(body));
      return true;
    } catch {
      return false;
    }
  }
}
