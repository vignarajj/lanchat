// This browser's view of the server's admin (0.9): what the server says about
// itself, and whether this tab is signed in.

import {
  AdminError,
  adminRequest,
  apiBase,
  loadAdminToken,
  parseConfig,
  saveAdminToken,
  type ServerConfig,
} from "./admin-api.ts";
import { brand } from "./brand.svelte.ts";

class AdminState {
  /** Null until the server has answered, or when it could not. */
  config = $state<ServerConfig | null>(null);
  token = $state("");
  private base = "";
  private asked = 0;

  get signedIn(): boolean {
    return this.token !== "";
  }

  /** Ask the server behind `signalingUrl` about itself. */
  async refresh(signalingUrl: string): Promise<void> {
    const base = apiBase(signalingUrl);
    const asked = ++this.asked;
    if (base !== this.base) {
      this.base = base ?? "";
      this.config = null;
      this.token = "";
    }
    if (!base) return;
    const config = await adminRequest<unknown>(base, "/config").then(parseConfig, () => null);
    if (asked !== this.asked) return;
    this.config = config;
    // No answer keeps what was shown last time.
    if (config) brand.use(config);
    const token = config?.admin ? loadAdminToken(base) : "";
    if (!token) {
      this.token = "";
      return;
    }
    // A server that has restarted no longer knows it.
    try {
      await adminRequest(base, "/admin/session", { token });
      this.token = token;
    } catch (error) {
      if (error instanceof AdminError && error.status === 401) this.keep("");
    }
  }

  private keep(token: string): void {
    this.token = token;
    saveAdminToken(this.base, token);
  }

  /** A call that needs the admin; being signed out is noticed here. */
  async call<T>(path: string, body?: unknown): Promise<T> {
    try {
      return await adminRequest<T>(this.base, path, { token: this.token, ...(body === undefined ? {} : { body }) });
    } catch (error) {
      if (error instanceof AdminError && error.code === "signed-out") this.keep("");
      throw error;
    }
  }

  async setUp(passcode: string): Promise<void> {
    const { token } = await adminRequest<{ token: string }>(this.base, "/admin/setup", { body: { passcode } });
    this.keep(token);
    if (this.config) this.config = { ...this.config, setUp: true, canSetUp: false };
  }

  async signIn(passcode: string): Promise<void> {
    const { token } = await adminRequest<{ token: string }>(this.base, "/admin/login", { body: { passcode } });
    this.keep(token);
  }

  async changePasscode(current: string, next: string): Promise<void> {
    await this.call("/admin/passcode", { current, next });
  }

  /** Null goes back to the built-in name or logo. */
  async setBranding(change: { name?: string | null; logo?: string | null }): Promise<void> {
    brand.use(await this.call<{ name?: string; logo?: string }>("/admin/branding", change));
  }

  /** Null removes the limit. */
  async setFileLimit(bytes: number | null): Promise<void> {
    await this.call("/admin/files", { maxFileBytes: bytes });
    if (!this.config) return;
    const { maxFileBytes: _, ...rest } = this.config;
    this.config = bytes === null ? rest : { ...rest, maxFileBytes: bytes };
  }

  async signOut(): Promise<void> {
    await this.call("/admin/logout", {}).catch(() => {});
    this.keep("");
  }
}

export const admin = new AdminState();
