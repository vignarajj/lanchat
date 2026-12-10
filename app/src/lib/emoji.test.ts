import { describe, expect, it } from "vitest";
import {
  ALL_EMOJI,
  FREQUENT_MAX,
  SKIN_TONES,
  emojiKey,
  emojiName,
  emojiOnlyCount,
  isKnownEmoji,
  loadFrequentEmoji,
  loadRecentEmoji,
  loadTones,
  rememberEmoji,
  rememberTone,
  supportsTone,
  toneOf,
  withTone,
} from "./emoji.ts";
import { safeAvatar } from "./profile.ts";

function memoryStore() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

const MEDIUM = SKIN_TONES[2]!.modifier;
const DARK = SKIN_TONES[4]!.modifier;

describe("skin tones", () => {
  it("applies to hands and people, and not to faces or objects", () => {
    for (const yes of ["👋", "👍", "✌️", "🙏", "💪", "🧑‍💻", "🏃"]) expect(supportsTone(yes), yes).toBe(true);
    for (const no of ["😀", "🧠", "👀", "❤️", "🔥"]) expect(supportsTone(no), no).toBe(false);
  });

  it("puts the tone right after the first person, and keeps a ZWJ sequence together", () => {
    expect(withTone("👋", MEDIUM)).toBe("👋🏽");
    expect(withTone("🧑‍💻", DARK)).toBe("🧑🏿‍💻");
    expect(withTone("✌️", MEDIUM)).toBe("✌🏽");
    expect(withTone("😀", MEDIUM)).toBe("😀");
  });

  it("goes back to the plain emoji for the default tone", () => {
    expect(withTone("👋🏽", null)).toBe("👋");
    expect(withTone("✌🏽", null)).toBe("✌️");
    expect(withTone("🧑🏿‍💻", null)).toBe("🧑‍💻");
    expect(withTone("👋🏽", DARK)).toBe("👋🏿");
  });

  it("finds the tone, the storage key and the spoken name", () => {
    expect(toneOf("👋🏽")).toBe(MEDIUM);
    expect(toneOf("👋")).toBeNull();
    expect(emojiKey("✌🏽")).toBe(emojiKey("✌️"));
    expect(emojiName("👋🏽")).toBe("waving hand: medium skin tone");
    expect(emojiName("👋")).toBe("waving hand");
  });

  it("is still counted as emoji-only text, so it shows large", () => {
    expect(emojiOnlyCount("👋🏽")).toBe(1);
    expect(emojiOnlyCount("🧑🏿‍💻👍🏽")).toBe(2);
  });

  it("recognises every catalog emoji in every tone, and nothing else", () => {
    for (const entry of ALL_EMOJI) {
      expect(isKnownEmoji(entry.char), entry.name).toBe(true);
      if (supportsTone(entry.char)) {
        for (const tone of SKIN_TONES) {
          const toned = withTone(entry.char, tone.modifier);
          expect(toneOf(toned), `${entry.name} ${tone.id}`).toBe(tone.modifier);
          expect(isKnownEmoji(toned), `${entry.name} ${tone.id}`).toBe(true);
          expect(withTone(toned, null), `${entry.name} back`).toBe(entry.char);
        }
      }
    }
    expect(isKnownEmoji("hello")).toBe(false);
    expect(isKnownEmoji("abc😀")).toBe(false);
  });

  it("remembers the chosen tone for one emoji, and can forget it", () => {
    const store = memoryStore();
    expect(loadTones(store)).toEqual({});
    rememberTone("👋", MEDIUM, store);
    rememberTone("👍🏿", DARK, store); // given in any tone, stored under its key
    expect(loadTones(store)).toEqual({ [emojiKey("👋")]: MEDIUM, [emojiKey("👍")]: DARK });
    rememberTone("👋", null, store);
    expect(loadTones(store)).toEqual({ [emojiKey("👍")]: DARK });
  });

  it("ignores damaged or unknown stored tones", () => {
    const store = memoryStore();
    store.setItem("lanchat.emojiTones", JSON.stringify({ "👋": "x", abc: MEDIUM, "👍": MEDIUM }));
    expect(loadTones(store)).toEqual({ "👍": MEDIUM });
    store.setItem("lanchat.emojiTones", "[1,2]");
    expect(loadTones(store)).toEqual({});
    store.setItem("lanchat.emojiTones", "not json");
    expect(loadTones(store)).toEqual({});
  });

  it("keeps toned emoji in the recent list", () => {
    const store = memoryStore();
    rememberEmoji("👋🏽", store);
    rememberEmoji("😀", store);
    expect(loadRecentEmoji(store)).toEqual(["😀", "👋🏽"]);
  });
});

describe("frequently used", () => {
  it("ranks by how often, then by how recently", () => {
    const store = memoryStore();
    for (const char of ["😀", "👍", "👍", "🔥", "🔥", "🔥", "😂"]) rememberEmoji(char, store);
    expect(loadFrequentEmoji(store)).toEqual(["🔥", "👍", "😂", "😀"]);
    rememberEmoji("😀", store);
    rememberEmoji("😀", store);
    expect(loadFrequentEmoji(store)).toEqual(["😀", "🔥", "👍", "😂"]);
  });

  it("counts emoji picked before counting began once", () => {
    const store = memoryStore();
    store.setItem("lanchat.recentEmoji", JSON.stringify(["😂", "😀"]));
    expect(loadFrequentEmoji(store)).toEqual(["😂", "😀"]);
    rememberEmoji("😀", store);
    expect(loadFrequentEmoji(store)).toEqual(["😀", "😂"]);
  });

  it("shows at most a couple of rows and survives damaged data", () => {
    const store = memoryStore();
    for (const entry of ALL_EMOJI.slice(0, FREQUENT_MAX + 6)) rememberEmoji(entry.char, store);
    expect(loadFrequentEmoji(store)).toHaveLength(FREQUENT_MAX);
    store.setItem("lanchat.emojiCounts", "{{{");
    expect(loadFrequentEmoji(store).length).toBeGreaterThan(0); // falls back to recents
    store.setItem("lanchat.emojiCounts", JSON.stringify({ abc: 99, "😀": -3, "😂": 1.5, "👍": 2 }));
    expect(loadFrequentEmoji(store)[0]).toBe("👍");
    expect(loadFrequentEmoji(null)).toEqual([]);
  });

  it("works without storage", () => {
    expect(rememberEmoji("😀", null)).toEqual(["😀"]);
    expect(loadTones(null)).toEqual({});
  });
});

describe("emoji as a profile picture", () => {
  it("accepts every emoji the picker offers, in every skin tone", () => {
    const rejected = ALL_EMOJI.flatMap((entry) =>
      [null, ...SKIN_TONES.map((t) => t.modifier)].map((tone) => withTone(entry.char, tone)),
    ).filter((char) => !safeAvatar(char));
    expect(rejected).toEqual([]);
  });
});
