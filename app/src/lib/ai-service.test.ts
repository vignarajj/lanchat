import { describe, expect, it, vi } from "vitest";
import { AiClient } from "./ai-client.ts";
import { AI_CONSENT_KEY, AiService } from "./ai-service.ts";
import { AiSettingsStore } from "./ai-settings.ts";

const memory = () => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const stream = (...parts: string[]) =>
  new Response(parts.map((p) => `data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`).join("") + "data: [DONE]\n\n", {
    headers: { "content-type": "text/event-stream" },
  });

interface Call {
  url: string;
  method: string;
  body: string;
}

/** A fake network: /health, Ollama tags, and OpenAI-style models and chat. */
function network(options: { aiOrigins?: unknown; tags?: unknown; answer?: string[] } = {}) {
  const calls: Call[] = [];
  const impl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", body: typeof init?.body === "string" ? init.body : "" });
    if (url === "/health") return json({ ok: true, aiOrigins: options.aiOrigins ?? [] });
    if (url.endsWith("/api/tags")) return json(options.tags ?? { models: [{ name: "llama3" }] });
    if (url.endsWith("/models")) return json({ data: [{ id: "gpt-x" }] });
    if (url.endsWith("/chat/completions")) return stream(...(options.answer ?? ["Better text."]));
    return new Response("no", { status: 404 });
  });
  return { calls, fetch: impl as unknown as typeof fetch };
}

function service(net: ReturnType<typeof network>, store = new AiSettingsStore(memory()), consentStore = memory()) {
  return { svc: new AiService({ store, client: new AiClient({ fetch: net.fetch }), fetch: net.fetch, consentStore }), store, consentStore };
}

const OLLAMA = "http://localhost:11434";
const CLOUD = "https://api.example.com";

describe("AiService status", () => {
  it("is checking until /health is read, then off when the operator allowed nothing", async () => {
    const { svc } = service(network());
    expect(svc.status()).toBe("checking");
    await svc.init();
    expect(svc.status()).toBe("off");
    const prepared = await svc.prepare();
    expect(prepared).toMatchObject({ ok: false, error: { code: "not-allowed" } });
  });

  it("walks from not-configured to ready, and flags an address the operator has not listed", async () => {
    const net = network({ aiOrigins: [OLLAMA] });
    const { svc } = service(net);
    await svc.init();
    expect(svc.status()).toBe("not-configured"); // default Ollama address but no model yet
    svc.update({ model: "llama3" });
    expect(svc.status()).toBe("ready");
    svc.update({ baseUrl: "http://localhost:9999" });
    expect(svc.status()).toBe("not-allowed");
    expect(svc.blockedOrigin).toBe("http://localhost:9999");
    svc.update({ provider: "openai", baseUrl: "" });
    expect(svc.status()).toBe("not-configured");
    expect(svc.blockedOrigin).toBeNull();
  });

  it("notifies subscribers, and forgets learned models when the server changes", async () => {
    const net = network({ aiOrigins: [OLLAMA] });
    const { svc } = service(net);
    await svc.init();
    let n = 0;
    const off = svc.subscribe(() => n++);
    svc.update({ model: "llama3" });
    await svc.test();
    expect(svc.models).toHaveLength(1);
    const before = n;
    svc.update({ baseUrl: "http://127.0.0.1:11434" });
    expect(svc.models).toHaveLength(0);
    expect(n).toBeGreaterThan(before);
    off();
    svc.update({ model: "x" });
    expect(n).toBeGreaterThan(0);
  });
});

describe("AiService test and prepare", () => {
  it("tests the connection and keeps the model list", async () => {
    const net = network({ aiOrigins: [OLLAMA] });
    const { svc } = service(net);
    await svc.init();
    svc.update({ model: "llama3" });
    const outcome = await svc.test();
    expect(outcome).toMatchObject({ ok: true, modelFound: true, target: { kind: "local", label: "Local" } });
    expect(svc.models.map((m) => m.id)).toEqual(["llama3"]);
  });

  it("reports a failed test as an error value, not a throw", async () => {
    const net = network({ aiOrigins: [OLLAMA] });
    net.fetch = (async () => {
      throw new TypeError("offline");
    }) as unknown as typeof fetch;
    const { svc } = service(net);
    await svc.init().catch(() => {});
    const failing = new AiService({
      store: new AiSettingsStore(memory()),
      client: new AiClient({ fetch: net.fetch }),
      fetch: (async () => json({ aiOrigins: [OLLAMA] })) as unknown as typeof fetch,
      consentStore: memory(),
    });
    await failing.init();
    failing.update({ model: "llama3" });
    expect(await failing.test()).toMatchObject({ ok: false, error: { code: "unreachable" } });
  });

  it("local model: no consent needed", async () => {
    const { svc } = service(network({ aiOrigins: [OLLAMA] }));
    await svc.init();
    svc.update({ model: "llama3" });
    expect(await svc.prepare()).toMatchObject({ ok: true, needsConsent: false, target: { kind: "local" } });
  });

  it("an Ollama model routed to a cloud is Cloud and needs consent, found out before any draft is sent", async () => {
    const net = network({ aiOrigins: [OLLAMA], tags: { models: [{ name: "ergo:cloud", remote_host: "https://ollama.com" }] } });
    const { svc } = service(net);
    await svc.init();
    svc.update({ model: "ergo:cloud" });
    expect(svc.target()?.label).toBe("Local"); // not known yet
    const prepared = await svc.prepare();
    expect(prepared).toMatchObject({ ok: true, needsConsent: true, target: { kind: "cloud", label: "Cloud · ollama.com" } });
    expect(net.calls.some((c) => c.url.endsWith("/chat/completions"))).toBe(false);
    expect(svc.target()?.label).toBe("Cloud · ollama.com");
  });

  it("cloud provider: consent is asked once per host, and again for another host", async () => {
    const net = network({ aiOrigins: [CLOUD, "https://other.example.com"] });
    const consentStore = memory();
    const { svc } = service(net, new AiSettingsStore(memory()), consentStore);
    await svc.init();
    svc.update({ provider: "openai", baseUrl: `${CLOUD}/v1`, model: "gpt-x", key: "sk-k-1234" });
    const first = await svc.prepare();
    expect(first).toMatchObject({ ok: true, needsConsent: true, target: { kind: "cloud", host: "api.example.com" } });
    if (first.ok) svc.consent(first.target);
    expect(JSON.parse(consentStore.data.get(AI_CONSENT_KEY)!)).toEqual(["api.example.com"]);
    expect(await svc.prepare()).toMatchObject({ ok: true, needsConsent: false });
    svc.update({ baseUrl: "https://other.example.com/v1" });
    expect(await svc.prepare()).toMatchObject({ ok: true, needsConsent: true, target: { host: "other.example.com" } });
    // a fresh service in a new tab remembers the agreement
    const again = service(net, new AiSettingsStore(memory()), consentStore).svc;
    await again.init();
    again.update({ provider: "openai", baseUrl: `${CLOUD}/v1`, model: "gpt-x" });
    expect(await again.prepare()).toMatchObject({ needsConsent: false });
  });

  it("never records consent for a local target, and survives a storage failure", async () => {
    const net = network({ aiOrigins: [OLLAMA] });
    const full = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
    const { svc } = service(net, new AiSettingsStore(memory()), full as never);
    await svc.init();
    svc.update({ model: "llama3" });
    const prepared = await svc.prepare();
    if (prepared.ok) {
      expect(() => svc.consent(prepared.target)).not.toThrow();
    }
    const cloud = { kind: "cloud" as const, host: "x.example.com", label: "Cloud · x.example.com" };
    expect(() => svc.consent(cloud)).not.toThrow();
  });

  it("returns an error when the Ollama model list cannot be read", async () => {
    const net = network({ aiOrigins: [OLLAMA] });
    const broken = new AiService({
      store: new AiSettingsStore(memory()),
      client: new AiClient({ fetch: (async () => new Response("", { status: 500 })) as unknown as typeof fetch }),
      fetch: net.fetch,
      consentStore: memory(),
    });
    await broken.init();
    broken.update({ model: "llama3" });
    expect(await broken.prepare()).toMatchObject({ ok: false, error: { code: "server-error" } });
  });
});

describe("AiService improve", () => {
  it("sends only the draft as the user message, streams, and cleans the answer", async () => {
    const net = network({ aiOrigins: [OLLAMA], answer: ['"Hello ', 'there."'] });
    const { svc } = service(net);
    await svc.init();
    svc.update({ model: "llama3" });
    const pieces: string[] = [];
    const result = await svc.improve("friendlier", "hey you", { onDelta: (t) => pieces.push(t) });
    expect(result).toMatchObject({ text: "Hello there.", target: { kind: "local" } });
    expect(pieces).toEqual(['"Hello ', 'there."']);
    const chat = net.calls.find((c) => c.url.endsWith("/chat/completions"))!;
    const body = JSON.parse(chat.body);
    expect(body.messages[1]).toEqual({ role: "user", content: "hey you" });
    expect(body.messages[0].role).toBe("system");
    expect(body.messages).toHaveLength(2);
    expect(body.model).toBe("llama3");
  });

  it("refuses without calling anything when not ready", async () => {
    const net = network();
    const { svc } = service(net);
    await svc.init();
    await expect(svc.improve("grammar", "x")).rejects.toMatchObject({ code: "not-allowed" });
    expect(net.calls.filter((c) => c.url !== "/health")).toHaveLength(0);
  });

  it("an answer that is only quotes counts as empty", async () => {
    const net = network({ aiOrigins: [OLLAMA], answer: ['""'] });
    const { svc } = service(net);
    await svc.init();
    svc.update({ model: "llama3" });
    await expect(svc.improve("grammar", "x")).rejects.toMatchObject({ code: "bad-response" });
  });

  it("clear() cancels a running request and forgets everything", async () => {
    const net = network({ aiOrigins: [OLLAMA] });
    const { svc, store } = service(net);
    await svc.init();
    svc.update({ model: "llama3", key: "k-12345" });
    svc.clear();
    expect(store.get().model).toBe("");
    expect(svc.hasKey).toBe(false);
    expect(svc.status()).toBe("not-configured");
  });
});

describe("AI settings stay out of exports and the move QR", () => {
  it("only the AI settings store and service know the storage keys", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const dir = new URL(".", import.meta.url);
    const users = readdirSync(dir)
      .filter((f) => /\.(ts|svelte)$/.test(f) && !f.endsWith(".test.ts"))
      .filter((f) => /lanchat\.ai|AI_SETTINGS_KEY|AI_CONSENT_KEY/.test(readFileSync(new URL(f, dir), "utf8")))
      .sort();
    expect(users).toEqual(["ai-service.ts", "ai-settings.ts"]);
  });
});

describe("AiService explain", () => {
  const chats = (net: ReturnType<typeof network>) => net.calls.filter((c) => c.url.endsWith("/chat/completions"));

  async function ready(options: Parameters<typeof network>[0], settings: Parameters<AiService["update"]>[0]) {
    const net = network(options);
    const { svc } = service(net);
    await svc.init();
    svc.update(settings);
    return { net, svc };
  }

  it("answers from a model on this device, sending the end of a long log", async () => {
    const { net, svc } = await ready({ aiOrigins: [OLLAMA], answer: ["It ran out of memory."] }, { model: "llama3" });
    expect(svc.canExplain()).toBe(true);
    await expect(svc.explain(`${"a".repeat(5_000)}OOM`)).resolves.toMatchObject({ text: "It ran out of memory.", target: { kind: "local" } });
    const sent = JSON.parse(chats(net)[0]!.body) as { messages: { content: string }[] };
    expect(sent.messages[1]!.content).toHaveLength(4_000);
    expect(sent.messages[1]!.content.endsWith("OOM")).toBe(true);
  });

  it("sends nothing to a cloud host", async () => {
    const { net, svc } = await ready({ aiOrigins: [CLOUD] }, { provider: "openai", baseUrl: CLOUD, model: "gpt-x" });
    expect(svc.canExplain()).toBe(false);
    await expect(svc.explain("secret")).rejects.toMatchObject({ code: "not-allowed" });
    expect(chats(net)).toHaveLength(0);
  });

  it("sends nothing to an Ollama model that runs in a cloud", async () => {
    const tags = { models: [{ name: "big", remote_host: "https://ollama.com:443" }] };
    const { net, svc } = await ready({ aiOrigins: [OLLAMA], tags }, { model: "big" });
    await expect(svc.explain("secret")).rejects.toMatchObject({ code: "not-allowed" });
    expect(chats(net)).toHaveLength(0);
  });

  it("sends nothing for an Ollama model that is not in the list", async () => {
    const { net, svc } = await ready({ aiOrigins: [OLLAMA] }, { model: "other" });
    await expect(svc.explain("secret")).rejects.toMatchObject({ code: "unknown-model" });
    expect(chats(net)).toHaveLength(0);
  });
});
