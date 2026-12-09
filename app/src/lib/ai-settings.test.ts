import { describe, expect, it, vi } from "vitest";
import {
  AI_SETTINGS_KEY,
  AiSettingsStore,
  DEFAULT_AI_SETTINGS,
  checkBaseUrl,
  checkOriginAllowed,
  classifyTarget,
  loadAiOrigins,
  sanitizeAiOrigins,
} from "./ai-settings.ts";

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

describe("checkBaseUrl", () => {
  it("accepts a local Ollama address and an https API base, trimmed and normalized", () => {
    expect(checkBaseUrl(" http://localhost:11434/ ", "ollama")).toEqual({
      ok: true,
      url: "http://localhost:11434",
      origin: "http://localhost:11434",
      host: "localhost:11434",
    });
    expect(checkBaseUrl("https://API.example.com/v1/", "openai")).toMatchObject({
      ok: true,
      url: "https://api.example.com/v1",
      origin: "https://api.example.com",
    });
    expect(checkBaseUrl("http://127.0.0.1:8080/v1", "openai")).toMatchObject({ ok: true, url: "http://127.0.0.1:8080/v1" });
  });

  it.each([
    ["", "ollama", /Enter the address/],
    ["localhost:11434", "ollama", /not a web address|http/],
    ["ftp://example.com", "openai", /start with http or https/],
    ["https://user:pw@example.com", "openai", /user name/],
    ["https://example.com/v1?x=1", "openai", /\? or #/],
    ["https://example.com/v1#x", "openai", /\? or #/],
    ["http://192.168.1.4:11434", "ollama", /https/],
    ["http://ollama.lan", "openai", /https/],
    ["http://localhost:11434/api", "ollama", /only the address/],
  ] as const)("refuses %j for %s", (value, provider, message) => {
    const result = checkBaseUrl(value, provider);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(message);
  });
});

describe("operator allow-list", () => {
  it("cleans what /health reports: only plain origins, no duplicates", () => {
    expect(sanitizeAiOrigins(["http://localhost:11434", "https://a.example.com", "https://a.example.com"])).toEqual([
      "http://localhost:11434",
      "https://a.example.com",
    ]);
    expect(sanitizeAiOrigins(["https://a.example.com/v1", "ftp://x", 7, null, "not a url", "https://A.example.com"])).toEqual([]);
    expect(sanitizeAiOrigins(undefined)).toEqual([]);
    expect(sanitizeAiOrigins("https://a.example.com")).toEqual([]);
  });

  it("reads aiOrigins from /health, and treats an old server or any failure as none", async () => {
    const ok = vi.fn(async () => new Response(JSON.stringify({ ok: true, aiOrigins: ["http://localhost:11434"] })));
    expect(await loadAiOrigins(ok as unknown as typeof fetch)).toEqual(["http://localhost:11434"]);
    expect(ok).toHaveBeenCalledWith("/health", { cache: "no-store" });
    const old = vi.fn(async () => new Response(JSON.stringify({ ok: true, version: "0.6.0" })));
    expect(await loadAiOrigins(old as unknown as typeof fetch)).toEqual([]);
    const bad = vi.fn(async () => new Response("nope", { status: 500 }));
    expect(await loadAiOrigins(bad as unknown as typeof fetch)).toEqual([]);
    const down = vi.fn(async () => {
      throw new TypeError("offline");
    });
    expect(await loadAiOrigins(down as unknown as typeof fetch)).toEqual([]);
    const junk = vi.fn(async () => new Response("<html>"));
    expect(await loadAiOrigins(junk as unknown as typeof fetch)).toEqual([]);
  });

  it("allows an endpoint only when its origin is listed; an empty list means off", () => {
    expect(checkOriginAllowed("http://localhost:11434", [])).toEqual({ allowed: false, origin: "http://localhost:11434", reason: "off" });
    expect(checkOriginAllowed("https://api.example.com/v1", ["https://api.example.com"])).toEqual({
      allowed: true,
      origin: "https://api.example.com",
    });
    expect(checkOriginAllowed("https://other.example.com/v1", ["https://api.example.com"])).toEqual({
      allowed: false,
      origin: "https://other.example.com",
      reason: "not-listed",
    });
    // a different port is a different origin
    expect(checkOriginAllowed("http://localhost:9999", ["http://localhost:11434"])).toMatchObject({ allowed: false, reason: "not-listed" });
  });
});

describe("classifyTarget", () => {
  it("is Local for loopback and Cloud with the host otherwise", () => {
    expect(classifyTarget("http://localhost:11434")).toEqual({ kind: "local", host: "localhost:11434", label: "Local" });
    expect(classifyTarget("http://127.0.0.1:11434")).toMatchObject({ kind: "local", label: "Local" });
    expect(classifyTarget("http://[::1]:11434")).toMatchObject({ kind: "local", label: "Local" });
    expect(classifyTarget("https://api.example.com/v1")).toEqual({ kind: "cloud", host: "api.example.com", label: "Cloud · api.example.com" });
  });

  it("is Cloud for a local Ollama model that lists a remote host", () => {
    expect(classifyTarget("http://localhost:11434", "https://ollama.com")).toEqual({
      kind: "cloud",
      host: "ollama.com",
      label: "Cloud · ollama.com",
    });
  });

  it("never calls an unreadable address local", () => {
    expect(classifyTarget("not a url").kind).toBe("cloud");
  });
});

describe("AiSettingsStore", () => {
  it("starts with the defaults and an empty key", () => {
    const store = new AiSettingsStore(memoryStore());
    expect(store.get()).toEqual(DEFAULT_AI_SETTINGS);
    expect(store.hasKey()).toBe(false);
  });

  it("keeps the key in memory only by default", () => {
    const backing = memoryStore();
    const store = new AiSettingsStore(backing);
    expect(store.update({ provider: "openai", baseUrl: "https://api.example.com/v1/", model: "gpt-x", key: "sk-secret-123" })).toBe(true);
    expect(store.getKey()).toBe("sk-secret-123");
    const saved = backing.data.get(AI_SETTINGS_KEY)!;
    expect(saved).not.toContain("sk-secret-123");
    expect(JSON.parse(saved)).toEqual({ provider: "openai", baseUrl: "https://api.example.com/v1", model: "gpt-x", remember: false });
    // a new tab (new store) does not have the key
    const next = new AiSettingsStore(backing);
    expect(next.get().model).toBe("gpt-x");
    expect(next.hasKey()).toBe(false);
  });

  it("stores the key only while Remember is on, and removes it when it is turned off", () => {
    const backing = memoryStore();
    const store = new AiSettingsStore(backing);
    store.update({ provider: "openai", baseUrl: "https://api.example.com/v1", model: "m", key: "sk-secret-123", remember: true });
    expect(JSON.parse(backing.data.get(AI_SETTINGS_KEY)!).key).toBe("sk-secret-123");
    expect(new AiSettingsStore(backing).getKey()).toBe("sk-secret-123");
    store.update({ remember: false });
    expect(backing.data.get(AI_SETTINGS_KEY)).not.toContain("sk-secret-123");
    expect(store.getKey()).toBe("sk-secret-123"); // still in this tab's memory
    expect(new AiSettingsStore(backing).hasKey()).toBe(false);
  });

  it("clear() forgets settings, key and the stored copy", () => {
    const backing = memoryStore();
    const store = new AiSettingsStore(backing);
    store.update({ model: "m", key: "k-1234", remember: true });
    store.clear();
    expect(store.get()).toEqual(DEFAULT_AI_SETTINGS);
    expect(store.hasKey()).toBe(false);
    expect(backing.data.has(AI_SETTINGS_KEY)).toBe(false);
  });

  it("falls back to defaults for damaged or hostile stored data", () => {
    for (const bad of ["not json", "null", "[1]", '"x"', '{"provider":"evil","baseUrl":"javascript:alert(1)","model":5,"remember":"yes","key":"k-1234"}']) {
      const store = new AiSettingsStore(memoryStore({ [AI_SETTINGS_KEY]: bad }));
      expect(store.get()).toEqual(DEFAULT_AI_SETTINGS);
      expect(store.hasKey()).toBe(false);
    }
  });

  it("drops an invalid stored address instead of trusting it, and bounds the model name", () => {
    const stored = JSON.stringify({ provider: "openai", baseUrl: "http://192.168.1.9/v1", model: "m".repeat(500), remember: false });
    const store = new AiSettingsStore(memoryStore({ [AI_SETTINGS_KEY]: stored }));
    expect(store.get().baseUrl).toBe("");
    expect(store.get().model).toHaveLength(200);
  });

  it("does not use a remembered key unless Remember is on", () => {
    const stored = JSON.stringify({ provider: "ollama", baseUrl: "http://localhost:11434", model: "m", remember: false, key: "sk-stale-1234" });
    expect(new AiSettingsStore(memoryStore({ [AI_SETTINGS_KEY]: stored })).hasKey()).toBe(false);
  });

  it("reports a storage failure without losing the in-memory state, and works with no storage", () => {
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {},
    };
    const store = new AiSettingsStore(full);
    expect(store.update({ model: "m", key: "k-1234" })).toBe(false);
    expect(store.get().model).toBe("m");
    expect(store.getKey()).toBe("k-1234");
    const none = new AiSettingsStore(null);
    expect(none.update({ model: "x" })).toBe(true);
    expect(none.get().model).toBe("x");
  });
});
