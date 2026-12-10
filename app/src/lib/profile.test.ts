import { describe, expect, it } from "vitest";
import {
  AVATAR_MAX_CHARS,
  loadProfile,
  newProfile,
  profileSaved,
  safeAvatar,
  saveProfile,
  updateProfile,
  validNick,
  PROFILE_KEY,
} from "./profile.ts";
import { applyTheme, loadTheme, resolveTheme, saveTheme, THEME_KEY } from "./theme.ts";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

describe("profile", () => {
  it("validates nicknames 1–32 chars after trim", () => {
    expect(validNick("op")).toBe(true);
    expect(validNick("  op  ")).toBe(true);
    expect(validNick("")).toBe(false);
    expect(validNick("   ")).toBe(false);
    expect(validNick("x".repeat(32))).toBe(true);
    expect(validNick("x".repeat(33))).toBe(false);
  });

  it("accepts emoji and JPEG/PNG data URLs, rejects markup and SVG", () => {
    expect(safeAvatar("🦊")).toBe(true);
    expect(safeAvatar("data:image/png;base64,iVBORw0KGgo=")).toBe(true);
    expect(safeAvatar("<img src=x>")).toBe(false);
    expect(safeAvatar("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
    expect(safeAvatar("x".repeat(AVATAR_MAX_CHARS + 1))).toBe(false);
  });

  it("saves a rename or a removed avatar when there is no avatar", () => {
    const storage = { getItem: () => null, setItem: () => {} };
    const profile = { ...loadProfile(null), avatar: "🦊" };
    expect(updateProfile(profile, { avatar: "" }, storage).avatar).toBe("");
    expect(updateProfile({ ...profile, avatar: "" }, { nick: "Ana", avatar: "" }, storage).nick).toBe("Ana");
  });

  it("persists identity across nickname/avatar changes", () => {
    const storage = memoryStorage();
    const profile = newProfile(1);
    expect(saveProfile(profile, storage)).toBe(true);
    const renamed = updateProfile(profile, { nick: "new-name", avatar: "🦊" }, storage, 2);
    expect(renamed.id).toBe(profile.id);
    expect(renamed.nick).toBe("new-name");
    expect(loadProfile(storage)).toEqual(renamed);
    expect(JSON.parse(storage.map.get(PROFILE_KEY)!).id).toBe(profile.id);
  });

  it("rejects invalid updates and recovers from corrupt storage", () => {
    const storage = memoryStorage();
    const profile = newProfile(1);
    expect(() => updateProfile(profile, { nick: "" }, storage)).toThrow();
    expect(() => updateProfile(profile, { avatar: "<svg/>" }, storage)).toThrow();
    storage.map.set(PROFILE_KEY, "{not json");
    const recovered = loadProfile(storage, 5);
    expect(recovered.id).not.toBe(profile.id);
    expect(recovered.createdAt).toBe(5);
  });
});

describe("theme", () => {
  it("defaults to system, persists explicit choices, resolves both ways", () => {
    const storage = memoryStorage();
    expect(loadTheme(storage)).toBe("system");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
    expect(saveTheme("light", storage)).toBe(true);
    expect(loadTheme(storage)).toBe("light");
    expect(storage.map.get(THEME_KEY)).toBe("light");
  });

  it("applies the resolved theme to a document element", () => {
    const attrs = new Map<string, string>();
    const doc = {
      documentElement: {
        setAttribute: (key: string, value: string) => {
          attrs.set(key, value);
        },
      },
    };
    expect(applyTheme("light", doc as unknown as Document, true)).toBe("light");
    expect(attrs.get("data-theme")).toBe("light");
  });

  it("reports whether a profile was ever saved", () => {
    const storage = memoryStorage();
    expect(profileSaved(storage)).toBe(false);
    expect(profileSaved(null)).toBe(false);
    saveProfile(newProfile(1), storage);
    expect(profileSaved(storage)).toBe(true);
  });
});
