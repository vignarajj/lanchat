import { describe, expect, it } from "vitest";
import {
  AdminError,
  adminErrorText,
  adminRequest,
  apiBase,
  loadAdminToken,
  parseConfig,
  saveAdminToken,
} from "./admin-api.ts";

function memory() {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
}

const answer = (status: number, body: unknown) =>
  (async () => new Response(body === undefined ? "" : JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("admin api", () => {
  it("finds the https origin behind a signaling address", () => {
    expect(apiBase("wss://192.168.1.5:8443")).toBe("https://192.168.1.5:8443");
    expect(apiBase("https://chat.local/")).toBe("https://chat.local");
    expect(apiBase("ws://192.168.1.5:8443")).toBeNull();
    expect(apiBase("nonsense")).toBeNull();
  });

  it("reads the server's settings, and nothing from anything else", () => {
    expect(parseConfig({ admin: true, managedTls: true })?.managedTls).toBe(true);
    expect(parseConfig({ admin: true, managedTls: "yes" })?.managedTls).toBeUndefined();
    expect(parseConfig({ admin: false })).toEqual({ admin: false, setUp: false, canSetUp: false });
    expect(parseConfig({ admin: true, setUp: true, canSetUp: "yes" })).toEqual({ admin: true, setUp: true, canSetUp: false });
    expect(parseConfig("<!doctype html>")).toBeNull();
    expect(parseConfig(null)).toBeNull();
  });

  it("turns refusals into plain sentences", async () => {
    const locked = await adminRequest("https://x", "/admin/login", {
      body: {},
      fetcher: answer(429, { error: "locked", message: "m", retryAfterMs: 125_000 }),
    }).catch((e) => e);
    expect(locked).toBeInstanceOf(AdminError);
    expect(adminErrorText(locked)).toBe("Too many wrong passcodes. Try again in 3 minutes.");
    expect(adminErrorText(new AdminError("wrong", "wrong passcode", 401))).toBe("That passcode is not right.");
    expect(adminErrorText(new AdminError("bad-request", "send JSON", 415))).toBe("Send JSON.");
    expect(adminErrorText(new Error("boom"))).toBe("Something went wrong. Try again.");
  });

  it("sends the token, and a body only as a post", async () => {
    const seen: RequestInit[] = [];
    const fetcher = (async (_url: string, init: RequestInit) => {
      seen.push(init);
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    await adminRequest("https://x", "/admin/session", { token: "ab", fetcher });
    await adminRequest("https://x", "/admin/logout", { token: "ab", body: {}, fetcher });
    expect(seen.map((init) => init.method)).toEqual(["GET", "POST"]);
    expect(seen[0]!.headers).toEqual({ authorization: "Bearer ab" });
    expect(seen[1]!.body).toBe("{}");
  });

  it("keeps the token for its own server only", () => {
    const storage = memory();
    saveAdminToken("https://a", "t1", storage);
    expect(loadAdminToken("https://a", storage)).toBe("t1");
    expect(loadAdminToken("https://b", storage)).toBe("");
    saveAdminToken("https://a", "", storage);
    expect(loadAdminToken("https://a", storage)).toBe("");
  });
});
