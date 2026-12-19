// Bring-your-own-model AI assist, provider client (0.7 phase B; see
// docs/history/ROADMAP_0.7.md). The browser calls the model directly: this server
// never sees a draft, a key or an answer. One request at a time, with a
// connect timeout, an idle timeout, a total cap and cancel. Errors are a small
// fixed set with plain messages, and a key never appears in one.

import { checkBaseUrl, checkOriginAllowed, classifyTarget, type AiSettings, type AiTarget } from "./ai-settings.ts";

/** Longest draft sent to a model. */
export const DRAFT_MAX_CHARS = 4000;
/** Longest answer accepted back. */
export const ANSWER_MAX_CHARS = 20_000;

export type AiErrorCode =
  | "not-allowed"
  | "no-model"
  | "busy"
  | "too-long"
  | "unreachable"
  | "rejected-key"
  | "unknown-model"
  | "rate-limited"
  | "server-error"
  | "bad-response"
  | "timeout"
  | "cancelled";

export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AiError";
  }
}

export interface AiModel {
  id: string;
  /** Ollama lists this for a model it routes to its own cloud. */
  remoteHost?: string;
}

/** Everything one call needs; built by the caller from the store and /health. */
export interface AiEndpoint {
  settings: AiSettings;
  key: string;
  /** The operator's allow-list from /health. */
  aiOrigins: readonly string[];
  /** For the Local/Cloud badge: the chosen model's remote host, if it has one. */
  remoteHost?: string;
}

export interface ChatRequest {
  system?: string;
  user: string;
  onDelta?: (text: string) => void;
  signal?: AbortSignal;
}

export interface ChatResult {
  text: string;
  target: AiTarget;
}

export interface AiClientOptions {
  fetch?: typeof fetch;
  /** Until the first byte of the response. A cold local model can take a while. */
  connectTimeoutMs?: number;
  /** Between chunks while an answer streams. */
  idleTimeoutMs?: number;
  /** For the whole request. */
  totalTimeoutMs?: number;
}

interface Active {
  controller: AbortController;
  reason: "timeout" | "cancelled" | null;
  timers: Set<ReturnType<typeof setTimeout>>;
  /** Fires if no response headers arrive in time; cleared once they do. */
  connect: ReturnType<typeof setTimeout> | null;
}

const HINT_UNREACHABLE =
  "Could not reach the model. Check that it is running, that the address is right, and that it accepts requests from this page (for Ollama, OLLAMA_ORIGINS must include this page's address).";

function redact(text: string, key: string): string {
  let out = text.replace(/Bearer\s+\S+/gi, "Bearer [key]");
  if (key.length >= 4) out = out.split(key).join("[key]");
  return out.replace(/\s+/g, " ").trim().slice(0, 200);
}

export class AiClient {
  private readonly fetchImpl: typeof fetch;
  private readonly connectMs: number;
  private readonly idleMs: number;
  private readonly totalMs: number;
  private active: Active | null = null;

  constructor(options: AiClientOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.connectMs = options.connectTimeoutMs ?? 60_000;
    this.idleMs = options.idleTimeoutMs ?? 30_000;
    this.totalMs = options.totalTimeoutMs ?? 180_000;
  }

  get busy(): boolean {
    return this.active !== null;
  }

  /** Stops the request in flight, if any. */
  cancel(): void {
    this.stop("cancelled");
  }

  /** Models the endpoint offers. Doubles as the connection test. */
  async listModels(endpoint: AiEndpoint, signal?: AbortSignal): Promise<AiModel[]> {
    const urls = this.urls(endpoint);
    return this.run(endpoint, signal, async (run) => {
      const res = await this.send(run, urls.models, { method: "GET", headers: this.headers(endpoint, false) }, endpoint);
      const body = await this.readJson(res);
      return parseModels(body, endpoint.settings.provider);
    });
  }

  /** The configured model's presence on the endpoint, with where its text goes. */
  async testConnection(endpoint: AiEndpoint, signal?: AbortSignal): Promise<{ models: AiModel[]; modelFound: boolean; target: AiTarget }> {
    const models = await this.listModels(endpoint, signal);
    const chosen = models.find((m) => m.id === endpoint.settings.model);
    return {
      models,
      modelFound: chosen !== undefined,
      target: classifyTarget(endpoint.settings.baseUrl, chosen?.remoteHost ?? endpoint.remoteHost),
    };
  }

  /** Sends one prompt and streams the answer. Resolves with the whole text. */
  async chat(endpoint: AiEndpoint, request: ChatRequest): Promise<ChatResult> {
    if (endpoint.settings.model.trim() === "") throw new AiError("no-model", "Choose a model first.");
    if (request.user.length > DRAFT_MAX_CHARS) {
      throw new AiError("too-long", `That text is too long for AI assist (limit ${DRAFT_MAX_CHARS} characters).`);
    }
    const urls = this.urls(endpoint);
    const messages: { role: string; content: string }[] = [];
    if (request.system) messages.push({ role: "system", content: request.system });
    messages.push({ role: "user", content: request.user });
    // A thinking model can spend its whole output limit before it writes a
    // word, and these are short jobs, so Ollama is asked not to think.
    const body = { model: endpoint.settings.model, messages, stream: true };
    const quiet = endpoint.settings.provider === "ollama" ? { reasoning_effort: "none" } : {};
    return this.run(endpoint, request.signal, async (run) => {
      const post = (payload: object) =>
        this.send(run, urls.chat, { method: "POST", headers: this.headers(endpoint, true), body: JSON.stringify(payload) }, endpoint);
      // Some older Ollama releases refuse "none"; ask them again without it.
      const res = await post({ ...body, ...quiet }).catch((error: unknown) => {
        if (error instanceof AiError && error.code === "bad-response" && /reasoning|think/i.test(error.message)) return post(body);
        throw error;
      });
      const text = await this.readAnswer(run, res, endpoint, request.onDelta);
      return { text, target: classifyTarget(endpoint.settings.baseUrl, endpoint.remoteHost) };
    });
  }

  // ---- plumbing ---------------------------------------------------------

  private urls(endpoint: AiEndpoint): { models: string; chat: string } {
    const check = checkBaseUrl(endpoint.settings.baseUrl, endpoint.settings.provider);
    if (!check.ok) throw new AiError("not-allowed", check.error);
    const gate = checkOriginAllowed(check.url, endpoint.aiOrigins);
    if (!gate.allowed) {
      throw new AiError(
        "not-allowed",
        gate.reason === "off"
          ? "AI assist is turned off on this server."
          : `This server does not allow calls to ${gate.origin}. Ask the person who runs it to add that address to AI_ORIGINS.`,
      );
    }
    return endpoint.settings.provider === "ollama"
      ? { models: `${check.origin}/api/tags`, chat: `${check.origin}/v1/chat/completions` }
      : { models: `${check.url}/models`, chat: `${check.url}/chat/completions` };
  }

  private headers(endpoint: AiEndpoint, json: boolean): Record<string, string> {
    const headers: Record<string, string> = { accept: json ? "text/event-stream, application/json" : "application/json" };
    if (json) headers["content-type"] = "application/json";
    if (endpoint.key !== "") headers["authorization"] = `Bearer ${endpoint.key}`;
    return headers;
  }

  private async run<T>(endpoint: AiEndpoint, external: AbortSignal | undefined, body: (run: Active) => Promise<T>): Promise<T> {
    if (this.active) throw new AiError("busy", "Another AI request is still running.");
    if (external?.aborted) throw new AiError("cancelled", "Cancelled.");
    const run: Active = { controller: new AbortController(), reason: null, timers: new Set(), connect: null };
    this.active = run;
    const onExternal = (): void => this.stop("cancelled");
    external?.addEventListener("abort", onExternal, { once: true });
    this.arm(run, this.totalMs, "timeout");
    run.connect = this.arm(run, this.connectMs, "timeout");
    try {
      return await body(run);
    } catch (error) {
      throw this.normalize(error, run, endpoint);
    } finally {
      external?.removeEventListener("abort", onExternal);
      for (const timer of run.timers) clearTimeout(timer);
      run.timers.clear();
      if (this.active === run) this.active = null;
    }
  }

  private arm(run: Active, ms: number, reason: "timeout"): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => this.stop(reason), ms);
    run.timers.add(timer);
    return timer;
  }

  private stop(reason: "timeout" | "cancelled"): void {
    const run = this.active;
    if (!run || run.reason) return;
    run.reason = reason;
    run.controller.abort();
  }

  private async send(run: Active, url: string, init: RequestInit, endpoint: AiEndpoint): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        ...init,
        signal: run.controller.signal,
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        mode: "cors",
      });
    } catch (error) {
      if (run.reason) throw error;
      throw new AiError("unreachable", HINT_UNREACHABLE);
    }
    // Headers are in: the connect timer has done its job. Idle and total
    // timers cover the rest.
    if (run.connect) {
      clearTimeout(run.connect);
      run.timers.delete(run.connect);
      run.connect = null;
    }
    if (!res.ok) throw await this.httpError(res, endpoint);
    return res;
  }

  private async httpError(res: Response, endpoint: AiEndpoint): Promise<AiError> {
    let detail = "";
    try {
      const text = await res.text();
      try {
        const parsed = JSON.parse(text) as { error?: unknown };
        const err = parsed.error;
        detail = typeof err === "string" ? err : typeof err === "object" && err !== null ? String((err as { message?: unknown }).message ?? "") : "";
      } catch {
        detail = "";
      }
    } catch {
      detail = "";
    }
    detail = redact(detail, endpoint.key);
    const suffix = detail ? ` (${detail})` : "";
    switch (true) {
      case res.status === 401 || res.status === 403:
        return new AiError("rejected-key", `The model server did not accept the key${suffix}. Check it and try again.`);
      case res.status === 404 && /model/i.test(detail):
        return new AiError("unknown-model", `The model server does not have that model${suffix}.`);
      case res.status === 404:
        return new AiError("bad-response", "Nothing answered at that address. Check it, including any /v1 part.");
      case res.status === 429:
        return new AiError("rate-limited", `The model server says to slow down${suffix}. Try again shortly.`);
      case res.status >= 500:
        return new AiError("server-error", `The model server had a problem (${res.status})${suffix}.`);
      default:
        return new AiError("bad-response", `The model server refused the request (${res.status})${suffix}.`);
    }
  }

  private async readJson(res: Response): Promise<unknown> {
    try {
      return await res.json();
    } catch (error) {
      if (error instanceof AiError) throw error;
      // an aborted read surfaces as an abort; anything else is a body we cannot read
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      throw new AiError("bad-response", `The model server sent something that is not JSON.`);
    }
  }

  private async readAnswer(run: Active, res: Response, endpoint: AiEndpoint, onDelta?: (text: string) => void): Promise<string> {
    const type = res.headers.get("content-type") ?? "";
    let text = "";
    const add = (piece: string): void => {
      if (piece === "") return;
      text += piece;
      if (text.length > ANSWER_MAX_CHARS) {
        run.controller.abort();
        throw new AiError("bad-response", "The model's answer is too long to use.");
      }
      onDelta?.(piece);
    };

    if (type.includes("application/json")) {
      const body = (await this.readJson(res)) as { choices?: { message?: { content?: unknown }; finish_reason?: unknown }[]; error?: unknown };
      if (body.error) throw new AiError("server-error", `The model server reported an error (${redact(JSON.stringify(body.error), endpoint.key)}).`);
      const content = body.choices?.[0]?.message?.content;
      if (typeof content !== "string") throw new AiError("bad-response", "The model sent an answer in a shape this app does not understand.");
      add(content);
      return finalText(text, body.choices?.[0]?.finish_reason);
    }

    if (!res.body) throw new AiError("bad-response", "The model server sent no answer.");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finished = false;
    let finish: unknown;
    let idle: ReturnType<typeof setTimeout> | null = null;
    const touch = (): void => {
      if (idle) {
        clearTimeout(idle);
        run.timers.delete(idle);
      }
      idle = this.arm(run, this.idleMs, "timeout");
    };
    touch();
    const handle = (line: string): void => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) return;
      const payload = trimmed.slice(5).trim();
      if (payload === "[DONE]") {
        finished = true;
        return;
      }
      let parsed: { error?: unknown; choices?: { delta?: { content?: unknown }; text?: unknown; finish_reason?: unknown }[] };
      try {
        parsed = JSON.parse(payload);
      } catch {
        throw new AiError("bad-response", "The model sent a part of the answer this app could not read.");
      }
      if (parsed.error) {
        const err = parsed.error;
        const message = typeof err === "string" ? err : String((err as { message?: unknown }).message ?? "");
        throw new AiError("server-error", `The model server reported an error${message ? ` (${redact(message, endpoint.key)})` : ""}.`);
      }
      const choice = parsed.choices?.[0];
      const piece = choice?.delta?.content ?? choice?.text;
      if (typeof piece === "string") add(piece);
      finish = choice?.finish_reason ?? finish;
    };

    while (!finished) {
      const { done, value } = await reader.read();
      if (done) break;
      touch();
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0 && !finished) {
        handle(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
      }
    }
    if (!finished && buffer.trim() !== "") handle(buffer);
    if (finished) {
      try {
        await reader.cancel();
      } catch {
        // the stream is already closed
      }
    }
    return finalText(text, finish);
  }

  private normalize(error: unknown, run: Active, endpoint: AiEndpoint): AiError {
    if (error instanceof AiError) return error;
    if (run.reason === "timeout") return new AiError("timeout", "The model took too long to answer.");
    if (run.reason === "cancelled") return new AiError("cancelled", "Cancelled.");
    if (error instanceof DOMException && error.name === "AbortError") return new AiError("cancelled", "Cancelled.");
    const message = error instanceof Error ? redact(error.message, endpoint.key) : "";
    return new AiError("unreachable", message ? `${HINT_UNREACHABLE} (${message})` : HINT_UNREACHABLE);
  }
}

function finalText(text: string, finish: unknown): string {
  const trimmed = text.trim();
  if (trimmed === "") {
    const why = finish === "length" ? "The model ran out of room before it wrote an answer. Try shorter text, or another model." : "The model sent back an empty answer.";
    throw new AiError("bad-response", why);
  }
  return trimmed;
}

function parseModels(body: unknown, provider: AiSettings["provider"]): AiModel[] {
  if (typeof body !== "object" || body === null) throw new AiError("bad-response", "The model list is not in a shape this app understands.");
  const out: AiModel[] = [];
  if (provider === "ollama") {
    const models = (body as { models?: unknown }).models;
    if (!Array.isArray(models)) throw new AiError("bad-response", "That does not look like an Ollama server.");
    for (const item of models) {
      const entry = item as { name?: unknown; model?: unknown; remote_host?: unknown };
      const id = typeof entry.name === "string" ? entry.name : typeof entry.model === "string" ? entry.model : "";
      if (id === "") continue;
      out.push(typeof entry.remote_host === "string" && entry.remote_host !== "" ? { id, remoteHost: entry.remote_host } : { id });
    }
  } else {
    const data = (body as { data?: unknown }).data;
    if (!Array.isArray(data)) throw new AiError("bad-response", "That does not look like an OpenAI-style server.");
    for (const item of data) {
      const id = (item as { id?: unknown }).id;
      if (typeof id === "string" && id !== "") out.push({ id });
    }
  }
  return out;
}
