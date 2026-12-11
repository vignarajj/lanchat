import { describe, expect, it } from "vitest";
import {
  MAX_CUSTOM_STICKERS,
  STICKER_PACKS,
  builtinSticker,
  makeStickerData,
  stickerName,
  type StickerCanvas,
} from "./stickers.ts";
import { STICKER_DATA_MAX, decodeFrame, encodeFrame, parseSticker, type MessageFrame } from "./wire.ts";
import { emojiOnlyCount, loadRecentEmoji, rememberEmoji, searchEmoji, EMOJI_CATEGORIES, RECENT_MAX } from "./emoji.ts";
import { Messenger } from "./messaging.ts";
import { MemoryChatStorage } from "./storage-memory.ts";
import type { Profile } from "./profile.ts";
import { conversationIdFor } from "./wire.ts";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

describe("sticker wire format", () => {
  it("accepts built-in references and small custom images only", () => {
    expect(parseSticker({ pack: "faces", id: "happy" })).toEqual({ pack: "faces", id: "happy" });
    expect(parseSticker({ pack: "custom", id: "a1", data: PNG })).toEqual({ pack: "custom", id: "a1", data: PNG });
    expect(parseSticker({ pack: "faces", id: "happy", data: PNG })).toBeNull(); // built-ins carry no image
    expect(parseSticker({ pack: "custom", id: "a1" })).toBeNull();
    expect(parseSticker({ pack: "custom", id: "a1", data: "data:image/svg+xml;base64,PHN2Zz4=" })).toBeNull();
    expect(parseSticker({ pack: "custom", id: "a1", data: "javascript:alert(1)" })).toBeNull();
    expect(parseSticker({ pack: "custom", id: "a1", data: `data:image/png;base64,${"A".repeat(STICKER_DATA_MAX)}` })).toBeNull();
    expect(parseSticker({ pack: "Faces!", id: "happy" })).toBeNull();
    expect(parseSticker({ pack: "faces", id: "../x" })).toBeNull();
    expect(parseSticker("faces/happy")).toBeNull();
  });

  it("validates the sticker on msg frames and drops unknown extra fields", () => {
    const base: MessageFrame = {
      v: 1, kind: "msg", room: "ABC234", conversationId: "dm:a:b", sender: "a", id: "m1", ts: 1, seq: 0, text: "",
    };
    const ok = decodeFrame(encodeFrame({ ...base, sticker: { pack: "faces", id: "wow", extra: 1 } as never }));
    expect(ok).toMatchObject({ kind: "msg", sticker: { pack: "faces", id: "wow" } });
    expect((ok as MessageFrame).sticker).not.toHaveProperty("extra");
    expect(decodeFrame(encodeFrame({ ...base, sticker: { pack: "custom", id: "x", data: "nope" } }))).toBeNull();
    expect(decodeFrame(encodeFrame(base))).not.toHaveProperty("sticker");
  });
});

describe("built-in stickers", () => {
  it("ships three original packs with unique ids, names and self-contained SVG", () => {
    expect(STICKER_PACKS.map((p) => p.id)).toEqual(["faces", "notes", "work"]);
    expect(STICKER_PACKS.map((p) => p.stickers.length)).toEqual([24, 24, 12]);
    for (const pack of STICKER_PACKS) {
      expect(pack.stickers.length).toBeGreaterThanOrEqual(8);
      expect(new Set(pack.stickers.map((s) => s.id)).size).toBe(pack.stickers.length);
      for (const sticker of pack.stickers) {
        expect(parseSticker({ pack: pack.id, id: sticker.id })).not.toBeNull();
        expect(sticker.svg.startsWith("<svg")).toBe(true);
        // Nothing to fetch and nothing to run.
        expect(sticker.svg).not.toMatch(/https?:|href|<script|on[a-z]+=/i);
      }
    }
    expect(builtinSticker("faces", "love")?.name).toBe("Face with heart eyes");
    expect(builtinSticker("faces", "missing")).toBeUndefined();
    expect(stickerName({ pack: "notes", id: "brb" })).toBe("Be right back");
    expect(stickerName({ pack: "custom", id: "x", data: PNG })).toBe("Custom sticker");
    expect(stickerName({ pack: "later-pack", id: "x" })).toBe("Sticker");
    expect(MAX_CUSTOM_STICKERS).toBe(60);
  });
});

describe("custom sticker encoding", () => {
  function fakeCanvas(results: (type: string, quality: number, size: number) => string) {
    const calls: { type: string; quality: number; size: number }[] = [];
    const draws: number[][] = [];
    const make = (): StickerCanvas => {
      const canvas: StickerCanvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          fillStyle: "",
          fillRect: () => {},
          clearRect: () => {},
          drawImage: (_img, sx, sy, sw, sh, dx, dy, dw, dh) => draws.push([sx, sy, sw, sh, dx, dy, dw, dh]),
        }),
        toDataURL: (type, quality = 0) => {
          calls.push({ type, quality, size: canvas.width });
          return results(type, quality, canvas.width);
        },
      };
      return canvas;
    };
    return { make, calls, draws };
  }
  const decode = (width: number, height: number) => async () => ({ width, height, source: {} as CanvasImageSource });

  it("crops the centre square and returns WebP when it fits", async () => {
    const c = fakeCanvas((type) => (type === "image/webp" ? "data:image/webp;base64,AAAA" : PNG));
    const data = await makeStickerData(new Blob([], { type: "image/jpeg" }), { decode: decode(800, 600), canvas: c.make });
    expect(data).toBe("data:image/webp;base64,AAAA");
    expect(c.draws[0]).toEqual([100, 0, 600, 600, 0, 0, 256, 256]);
  });

  it("keeps the whole of a wide image when asked to contain it", async () => {
    const c = fakeCanvas(() => "data:image/webp;base64,AAAA");
    await makeStickerData(new Blob([], { type: "image/png" }), { decode: decode(800, 400), canvas: c.make, fit: "contain" });
    expect(c.draws[0]).toEqual([0, 0, 800, 400, 0, 64, 256, 128]);
  });

  it("falls back to JPEG without a WebP encoder and shrinks until it fits", async () => {
    const big = `data:image/jpeg;base64,${"A".repeat(STICKER_DATA_MAX)}`;
    const c = fakeCanvas((type, _q, size) => (type === "image/webp" ? "data:image/png;base64,AAAA" : size > 160 ? big : "data:image/jpeg;base64,BBBB"));
    const data = await makeStickerData(new Blob([], { type: "image/png" }), { decode: decode(1000, 1000), canvas: c.make });
    expect(data).toBe("data:image/jpeg;base64,BBBB");
    expect(c.calls.some((call) => call.size === 256)).toBe(true);
    expect(c.calls.at(-1)?.size).toBe(160);
  });

  it("refuses non-images, tiny images and images that never fit", async () => {
    const c = fakeCanvas(() => `data:image/jpeg;base64,${"A".repeat(STICKER_DATA_MAX)}`);
    await expect(makeStickerData(new Blob([], { type: "text/plain" }))).rejects.toThrow("PNG, JPEG");
    await expect(makeStickerData(new Blob([], { type: "image/png" }), { decode: decode(10, 10), canvas: c.make })).rejects.toThrow("too small");
    await expect(makeStickerData(new Blob([], { type: "image/png" }), { decode: decode(500, 500), canvas: c.make })).rejects.toThrow("too detailed");
    await expect(
      makeStickerData(new Blob([], { type: "image/png" }), { decode: async () => { throw new Error("bad"); }, canvas: c.make }),
    ).rejects.toThrow("could not be read");
  });
});

describe("emoji", () => {
  it("has unique characters with names in every category", () => {
    const chars = EMOJI_CATEGORIES.flatMap((c) => c.emoji.map((e) => e.char));
    expect(new Set(chars).size).toBe(chars.length);
    for (const entry of EMOJI_CATEGORIES.flatMap((c) => c.emoji)) {
      expect(entry.name.length).toBeGreaterThan(1);
      expect(entry.char).not.toMatch(/\s/);
    }
  });

  it("searches by name words", () => {
    expect(searchEmoji("thumbs").map((e) => e.char)).toEqual(["👍", "👎"]);
    expect(searchEmoji("heart eyes").map((e) => e.char)).toContain("😍");
    expect(searchEmoji("   ")).toEqual([]);
    // Everyday words find the usual emoji, not only their formal names.
    expect(searchEmoji("wave").map((e) => e.char)).toEqual(["👋", "🌊"]);
    expect(searchEmoji("lol").map((e) => e.char)).toContain("😂");
    expect(searchEmoji("coffee").map((e) => e.char)).toEqual(["☕"]);
  });

  it("remembers recent emoji, newest first, bounded and filtered", () => {
    const data = new Map<string, string>();
    const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    rememberEmoji("👍", store);
    rememberEmoji("😂", store);
    rememberEmoji("👍", store);
    expect(loadRecentEmoji(store)).toEqual(["👍", "😂"]);
    data.set("lanchat.recentEmoji", JSON.stringify(["<b>", "😂", 5]));
    expect(loadRecentEmoji(store)).toEqual(["😂"]);
    data.set("lanchat.recentEmoji", "{broken");
    expect(loadRecentEmoji(store)).toEqual([]);
    for (const e of EMOJI_CATEGORIES[0]!.emoji.slice(0, 30)) rememberEmoji(e.char, store);
    expect(loadRecentEmoji(store)).toHaveLength(RECENT_MAX);
  });

  it("detects short emoji-only messages", () => {
    expect(emojiOnlyCount("👍")).toBe(1);
    expect(emojiOnlyCount("😂😂 😂")).toBe(3);
    expect(emojiOnlyCount("🧑‍💻")).toBe(1);
    expect(emojiOnlyCount("❤️")).toBe(1);
    expect(emojiOnlyCount("👍🏽")).toBe(1);
    expect(emojiOnlyCount("😂😂😂😂")).toBe(0);
    expect(emojiOnlyCount("ok 👍")).toBe(0);
    expect(emojiOnlyCount("123")).toBe(0);
    expect(emojiOnlyCount("")).toBe(0);
  });
});

describe("sticker messages", () => {
  it("delivers a direct sticker and queues it while the person is offline", async () => {
    const alice: Profile = { id: "alice", nick: "Alice", avatar: "", createdAt: 0, updatedAt: 0 };
    const bob: Profile = { id: "bob", nick: "Bob", avatar: "", createdAt: 0, updatedAt: 0 };
    let up = true;
    let a!: Messenger;
    let b!: Messenger;
    a = new Messenger({
      storage: new MemoryChatStorage(), profile: alice, room: "ABC234",
      transport: { isOpen: (p) => up && p === "pB", send: (p, d) => { if (!up || p !== "pB") return false; b.receive("pA", d); return true; } },
    });
    b = new Messenger({
      storage: new MemoryChatStorage(), profile: bob, room: "ABC234",
      transport: { isOpen: (p) => up && p === "pA", send: (p, d) => { if (!up || p !== "pA") return false; a.receive("pB", d); return true; } },
    });
    a.announce("pB");
    b.announce("pA");
    const conv = conversationIdFor("alice", "bob");
    await a.openDirect("bob", "Bob");
    const sent = await a.sendSticker(conv, { pack: "notes", id: "thanks" });
    const waitFor = async (p: () => boolean) => { for (let i = 0; i < 500 && !p(); i++) await new Promise((r) => setTimeout(r, 2)); };
    await waitFor(() => b.getMessages(conv).length === 1);
    expect(b.getMessages(conv)[0]).toMatchObject({ id: sent.id, text: "", sticker: { pack: "notes", id: "thanks" } });
    expect(b.getConversation(conv)?.lastPreview).toBe("Sticker");
    up = false;
    a.handlePeerClose("pB");
    const queued = await a.sendSticker(conv, { pack: "custom", id: "c1", data: PNG });
    expect(queued.state).toBe("queued");
    await expect(a.sendSticker(conv, { pack: "custom", id: "c1" })).rejects.toThrow("invalid sticker");
  });
});
