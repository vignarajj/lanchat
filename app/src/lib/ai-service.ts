// The app's one AI assist service (0.7 phase C). It joins the settings store,
// the operator's allow-list from /health, the provider client and the
// per-host consent, and tells the screens what is possible right now. No DOM.

import { AiClient, AiError, DRAFT_MAX_CHARS, type AiEndpoint, type AiModel } from "./ai-client.ts";
import { buildExplainPrompt, buildImprovePrompt, cleanImproved, type ImproveStyle } from "./ai-assist.ts";
import {
  AiSettingsStore,
  checkBaseUrl,
  checkOriginAllowed,
  classifyTarget,
  loadAiOrigins,
  type AiSettings,
  type AiTarget,
} from "./ai-settings.ts";

export const AI_CONSENT_KEY = "lanchat.ai.consent.v1";

export type AiStatus =
  /** Still asking this server what the operator allows. */
  | "checking"
  /** The operator has not allowed any model origin. */
  | "off"
  /** Allowed, but no usable address or model is set yet. */
  | "not-configured"
  /** The chosen address is not on the operator's list. */
  | "not-allowed"
  | "ready";

export type TestOutcome =
  | { ok: true; models: AiModel[]; modelFound: boolean; target: AiTarget }
  | { ok: false; error: AiError };

export type PrepareOutcome = { ok: true; target: AiTarget; needsConsent: boolean } | { ok: false; error: AiError };

type KeyValueStore = Pick<Storage, "getItem" | "setItem">;

export interface AiServiceOptions {
  store?: AiSettingsStore;
  client?: AiClient;
  fetch?: typeof fetch;
  consentStore?: KeyValueStore | null;
}

function defaultConsentStore(): KeyValueStore | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export class AiService {
  readonly store: AiSettingsStore;
  private readonly client: AiClient;
  private readonly fetchImpl: typeof fetch;
  private readonly consentStore: KeyValueStore | null;
  private origins: string[] = [];
  private loaded = false;
  private modelList: AiModel[] = [];
  private listeners = new Set<() => void>();

  constructor(options: AiServiceOptions = {}) {
    this.store = options.store ?? new AiSettingsStore();
    this.client = options.client ?? new AiClient();
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.consentStore = options.consentStore === undefined ? defaultConsentStore() : options.consentStore;
  }

  /** Re-render hook: called after any change a screen may show. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  /** Asks this server which model origins the operator allowed. */
  async init(): Promise<void> {
    this.origins = await loadAiOrigins(this.fetchImpl);
    this.loaded = true;
    this.changed();
  }

  get aiOrigins(): readonly string[] {
    return this.origins;
  }

  get settings(): AiSettings {
    return this.store.get();
  }

  get hasKey(): boolean {
    return this.store.hasKey();
  }

  get models(): readonly AiModel[] {
    return this.modelList;
  }

  get busy(): boolean {
    return this.client.busy;
  }

  status(): AiStatus {
    if (!this.loaded) return "checking";
    if (this.origins.length === 0) return "off";
    const s = this.store.get();
    const check = checkBaseUrl(s.baseUrl, s.provider);
    if (!check.ok || s.model.trim() === "") return "not-configured";
    return checkOriginAllowed(check.url, this.origins).allowed ? "ready" : "not-allowed";
  }

  /** The origin to ask the operator to add, when the address is not allowed. */
  get blockedOrigin(): string | null {
    const s = this.store.get();
    const check = checkBaseUrl(s.baseUrl, s.provider);
    if (!check.ok) return null;
    const gate = checkOriginAllowed(check.url, this.origins);
    return gate.allowed ? null : gate.origin;
  }

  update(patch: Partial<AiSettings> & { key?: string }): boolean {
    const before = this.store.get();
    const ok = this.store.update(patch);
    const after = this.store.get();
    // A different server or provider invalidates what we learned about it.
    if (before.baseUrl !== after.baseUrl || before.provider !== after.provider) this.modelList = [];
    this.changed();
    return ok;
  }

  clear(): void {
    this.client.cancel();
    this.store.clear();
    this.modelList = [];
    this.changed();
  }

  private endpoint(): AiEndpoint {
    const settings = this.store.get();
    const remote = this.modelList.find((m) => m.id === settings.model)?.remoteHost;
    return { settings, key: this.store.getKey(), aiOrigins: this.origins, ...(remote ? { remoteHost: remote } : {}) };
  }

  /** Where the current model's text would go, as far as we know. */
  target(): AiTarget | null {
    const s = this.store.get();
    if (s.baseUrl === "") return null;
    const remote = this.modelList.find((m) => m.id === s.model)?.remoteHost;
    return classifyTarget(s.baseUrl, remote);
  }

  /** Checks the connection and learns the model list (and any remote hosts). */
  async test(signal?: AbortSignal): Promise<TestOutcome> {
    try {
      const result = await this.client.testConnection(this.endpoint(), signal);
      this.modelList = result.models;
      this.changed();
      return { ok: true, ...result };
    } catch (error) {
      return { ok: false, error: asAiError(error) };
    }
  }

  private consented(): string[] {
    try {
      const parsed: unknown = JSON.parse(this.consentStore?.getItem(AI_CONSENT_KEY) ?? "[]");
      return Array.isArray(parsed) ? parsed.filter((h): h is string => typeof h === "string") : [];
    } catch {
      return [];
    }
  }

  /** Records that the person agreed to send drafts to this cloud host. */
  consent(target: AiTarget): void {
    if (target.kind !== "cloud") return;
    const hosts = this.consented();
    if (hosts.includes(target.host)) return;
    try {
      this.consentStore?.setItem(AI_CONSENT_KEY, JSON.stringify([...hosts, target.host].slice(-20)));
    } catch {
      // not remembered: the notice will show again next time
    }
  }

  /**
   * Before a draft is sent: learn where it would really go (an Ollama model
   * may be routed to a cloud, which only its model list says) and whether the
   * person has agreed to that host yet. Sends no draft.
   */
  async prepare(signal?: AbortSignal): Promise<PrepareOutcome> {
    if (this.status() !== "ready") return { ok: false, error: this.notReady() };
    const s = this.store.get();
    if (s.provider === "ollama" && !this.modelList.some((m) => m.id === s.model)) {
      try {
        this.modelList = await this.client.listModels(this.endpoint(), signal);
        this.changed();
      } catch (error) {
        return { ok: false, error: asAiError(error) };
      }
    }
    const target = this.target();
    if (!target) return { ok: false, error: this.notReady() };
    return { ok: true, target, needsConsent: target.kind === "cloud" && !this.consented().includes(target.host) };
  }

  /** Runs one "Improve my draft". Call prepare() first and honor needsConsent. */
  async improve(
    style: ImproveStyle,
    draft: string,
    handlers: { onDelta?: (text: string) => void; signal?: AbortSignal } = {},
  ): Promise<{ text: string; target: AiTarget }> {
    if (this.status() !== "ready") throw this.notReady();
    const prompt = buildImprovePrompt(style, draft);
    const result = await this.client.chat(this.endpoint(), {
      ...prompt,
      ...(handlers.onDelta ? { onDelta: handlers.onDelta } : {}),
      ...(handlers.signal ? { signal: handlers.signal } : {}),
    });
    const text = cleanImproved(result.text);
    if (text === "") throw new AiError("bad-response", "The model sent back an empty answer.");
    return { text, target: result.target };
  }

  /** Whether to offer "Explain": ready, and as far as we know on this device. */
  canExplain(): boolean {
    return this.status() === "ready" && this.target()?.kind === "local";
  }

  /**
   * Explains text that may be someone else's, so it goes only to a model on
   * this device. Checked here, after the model list says where a model really
   * runs, and before any of the text is sent.
   */
  async explain(
    text: string,
    handlers: { onDelta?: (text: string) => void; signal?: AbortSignal } = {},
  ): Promise<{ text: string; target: AiTarget }> {
    const prepared = await this.prepare(handlers.signal);
    if (!prepared.ok) throw prepared.error;
    if (prepared.target.kind !== "local") {
      throw new AiError("not-allowed", "Explain only works with a model on this device, so that other people’s words stay here.");
    }
    const { provider, model } = this.store.get();
    // An Ollama model we have not seen in its list could be run anywhere.
    if (provider === "ollama" && !this.modelList.some((m) => m.id === model)) {
      throw new AiError("unknown-model", "That model is not in Ollama’s list. Pick it again in Settings.");
    }
    const result = await this.client.chat(this.endpoint(), {
      ...buildExplainPrompt(text, DRAFT_MAX_CHARS),
      ...(handlers.onDelta ? { onDelta: handlers.onDelta } : {}),
      ...(handlers.signal ? { signal: handlers.signal } : {}),
    });
    const answer = result.text.trim();
    if (answer === "") throw new AiError("bad-response", "The model sent back an empty answer.");
    return { text: answer, target: result.target };
  }

  cancel(): void {
    this.client.cancel();
  }

  private notReady(): AiError {
    switch (this.status()) {
      case "off":
      case "checking":
        return new AiError("not-allowed", "AI assist is turned off on this server.");
      case "not-allowed":
        return new AiError("not-allowed", `This server does not allow calls to ${this.blockedOrigin ?? "that address"}.`);
      default:
        return new AiError("no-model", "Set up AI assist in Settings first.");
    }
  }
}

function asAiError(error: unknown): AiError {
  return error instanceof AiError ? error : new AiError("unreachable", "Could not reach the model.");
}
