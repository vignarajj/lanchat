import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { historyOwner, parseHistory, planImport, readHistoryText, type HistoryData } from "./history.ts";
import {
  MOVE_CHUNK_CHARS,
  MoveReceiver,
  MoveSender,
  isMoveFrame,
  moveSecretFromHash,
  moveUrl,
  parseMoveFrame,
  type MoveFrame,
} from "./move.ts";
import { MemoryChatStorage } from "./storage-memory.ts";
import { IdbChatStorage } from "./idb-storage.ts";
import { openLanChatDB } from "./db.ts";
import { Messenger } from "./messaging.ts";
import type { Profile } from "./profile.ts";
import { conversationIdFor } from "./wire.ts";
import type { ChatStorage } from "./storage.ts";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const me: Profile = { id: "alice", nick: "Alice", avatar: "🦊", createdAt: 1, updatedAt: 1 };
const fresh: Profile = { id: "newdevice", nick: "op42", avatar: "", createdAt: 5, updatedAt: 5 };
const conv = conversationIdFor("alice", "bob");

function conversation(extra: object = {}) {
  return {
    id: conv, peerId: "bob", nick: "Bob", avatar: "", room: "ABC234", createdAt: 1, updatedAt: 2,
    lastMessageAt: 2, lastPreview: "hi", unread: 1, draft: "", ...extra,
  };
}
function message(id: string, extra: object = {}) {
  return { id, conversationId: conv, direction: "out", senderId: "alice", seq: 0, ts: 1, text: `text ${id}`, state: "delivered", ...extra };
}
function file(id: string, extra: object = {}) {
  return {
    id, conversationId: conv, direction: "in", name: "a.txt", size: 3, type: "text/plain", sha256: "a".repeat(64),
    chunkSize: 3, totalChunks: 1, state: "complete", progress: 3, createdAt: 1, updatedAt: 1, stored: true, ...extra,
  };
}
function bundle(extra: object = {}) {
  return {
    app: "lanchat", version: 1, exportedAt: 1, scope: { type: "all" },
    profile: { id: "alice", nick: "Alice", avatar: "🦊" },
    conversations: [conversation()],
    groups: [{
      id: "grp:g1", room: "ABC234", name: "Team", hostId: "bob",
      members: [{ profileId: "bob", nick: "Bob", avatar: "" }, { profileId: "alice", nick: "Alice", avatar: "" }, { profileId: "cara", nick: "Cara", avatar: "" }],
      createdAt: 1, relaySeq: 3, state: "active", lastMessageAt: 2, lastPreview: "", unread: 0, draft: "",
    }],
    messages: [message("m1"), message("m2", { direction: "in", senderId: "bob", seq: 0, ts: 2 })],
    files: [file("f1")],
    stickers: [{ id: "s1", data: PNG, createdAt: 1 }],
    ...extra,
  };
}

describe("history files", () => {
  it("restores pins and checked interactions without carrying an old reaction quote", () => {
    const poll = { t: "poll", q: "When?", o: ["Now", "Later"] };
    const data = parseHistory(bundle({
      conversations: [conversation({ pinnedAt: 7 })],
      groups: [{ ...bundle().groups[0], pinnedAt: 8 }],
      messages: [
        message("poll", { conversationId: "grp:g1", app: { ...poll, extra: true } }),
        message("game", { app: { t: "game-invite", to: "bob", game: "ttt" } }),
        message("react", { app: { t: "react", m: "game", e: "👍" }, text: "Reacted 👍 to: old quote" }),
        message("invalid", { app: { t: "vote", p: "poll", c: -1 } }),
      ],
    })) as HistoryData;
    expect(data.conversations[0]?.pinnedAt).toBe(7);
    expect(data.groups[0]?.pinnedAt).toBe(8);
    expect(data.messages[0]?.app).toEqual(poll);
    expect(data.messages[1]?.app?.t).toBe("game-invite");
    expect(data.messages[2]?.text).toBe("Reacted 👍");
    expect(data.messages[3]?.app).toBeUndefined();
  });

  it("refuses anything that is not a LAN Chat history", () => {
    expect(parseHistory({ app: "other", version: 1 })).toMatch(/not a LAN Chat history/);
    expect(parseHistory({ app: "lanchat", version: 2 })).toMatch(/not a LAN Chat history/);
    expect(parseHistory({ app: "lanchat", version: 1, conversations: "x", groups: [], messages: [], files: [] })).toMatch(/damaged/);
    expect(() => readHistoryText("{not json")).toThrow("not a LAN Chat history");
  });

  it("rebuilds every record and skips what is out of shape", () => {
    const data = parseHistory(bundle({
      conversations: [conversation({ evil: "<script>", avatar: "<img>" }), { id: "dm:x|y" }],
      messages: [
        message("ok", { extra: 1 }),
        message("disappearing", { ttl: 300_000 }),
        message("tombstone", { expired: true, text: "" }),
        message("orphan", { conversationId: "dm:alice|zed" }),
        message("badsticker", { text: "", sticker: { pack: "custom", id: "x", data: "data:image/svg+xml;base64,AA==" } }),
        message("link", { link: { url: "javascript:alert(1)" } }),
      ],
      files: [file("moving", { state: "receiving", blob: "bytes" }), file("gone", { ttl: 300_000 }), file("bad", { sha256: "zz" })],
    })) as HistoryData;
    expect(data.conversations).toHaveLength(1);
    expect(data.conversations[0]).not.toHaveProperty("evil");
    expect(data.conversations[0]?.avatar).toBe("");
    expect(data.messages.map((m) => m.id)).toEqual(["ok"]);
    expect(data.messages[0]).not.toHaveProperty("extra");
    expect(data.files.map((f) => f.id)).toEqual(["moving"]);
    // A transfer that was moving cannot resume on another device; bytes never travel.
    expect(data.files[0]?.state).toBe("interrupted");
    expect(data.files[0]).not.toHaveProperty("blob");
    expect(data.files[0]).not.toHaveProperty("stored");
    expect(data.groups).toHaveLength(1);
    expect(data.stickers).toHaveLength(1);
  });

  it("works out whose history it is", () => {
    const data = parseHistory(bundle()) as HistoryData;
    expect(historyOwner(data)).toBe("alice");
    expect(historyOwner({ ...data, profile: undefined })).toBe("alice"); // older exports
    expect(historyOwner({ ...data, profile: { id: "mallory", nick: "M", avatar: "" } })).toBeNull();
    expect(historyOwner({ ...data, profile: undefined, conversations: [], messages: [] })).toBeUndefined();
  });

  it("takes over the profile only on a browser with no chats of its own", () => {
    const data = parseHistory(bundle()) as HistoryData;
    expect(planImport(data, me, true)).toMatchObject({ takesOver: false, profile: me });
    const moved = planImport(data, fresh, false, 9);
    expect(moved.takesOver).toBe(true);
    expect(moved.profile).toEqual({ id: "alice", nick: "Alice", avatar: "🦊", createdAt: 5, updatedAt: 9 });
    expect(() => planImport(data, fresh, true)).toThrow("already has chats of its own");
    // A 0.4.0 export: no profile, no stickers. The id comes from its chats.
    const { profile: _p, stickers: _s, ...old } = bundle();
    const older = planImport(parseHistory(old) as HistoryData, fresh, false, 9);
    expect(older.takesOver).toBe(true);
    expect(older.profile).toEqual({ id: "alice", nick: "op42", avatar: "", createdAt: 5, updatedAt: 9 });
    const empty = parseHistory(bundle({ conversations: [], groups: [], messages: [], files: [], stickers: [] })) as HistoryData;
    expect(() => planImport(empty, me, false)).toThrow("empty");
  });
});

async function storages(): Promise<[string, () => Promise<ChatStorage>][]> {
  let n = 0;
  return [
    ["memory", async () => new MemoryChatStorage()],
    ["indexeddb", async () => new IdbChatStorage(await openLanChatDB({ name: `history-${Date.now()}-${++n}` }))],
  ];
}

describe("merging history", async () => {
  for (const [name, make] of await storages()) {
    it(`merges once and skips what is already there (${name})`, async () => {
      const storage = await make();
      const data = parseHistory(bundle()) as HistoryData;
      const first = await storage.importHistory(data, 60);
      expect(first).toEqual({ conversations: 1, groups: 1, messages: 2, files: 1, stickers: 1, skipped: 0 });
      const again = await storage.importHistory(data, 60);
      expect(again).toEqual({ conversations: 0, groups: 0, messages: 0, files: 0, stickers: 0, skipped: 6 });
      expect((await storage.listMessages(conv)).map((m) => m.id)).toEqual(["m1", "m2"]);
      expect((await storage.getFile("f1"))?.blob).toBeUndefined();
      // The sticker limit holds.
      const many = { ...data, stickers: Array.from({ length: 5 }, (_, i) => ({ id: `x${i}`, data: PNG, createdAt: i })) };
      expect((await storage.importHistory(many, 3)).stickers).toBe(2);
      expect(await storage.listStickers()).toHaveLength(3);
    });
  }

  it("moves a chat without silently sending content from an untrusted backup", async () => {
    // Old device: a delivered message and one still waiting for Bob.
    const old = new MemoryChatStorage();
    const a = new Messenger({ storage: old, profile: me, room: "ABC234", transport: { isOpen: () => false, send: () => false } });
    await a.init();
    await a.openDirect("bob", "Bob");
    const waiting = await a.sendText(conv, "see you later");
    const exported = { ...(await old.exportData()), profile: { id: me.id, nick: me.nick, avatar: me.avatar } };

    // New device: no history, different random profile.
    const target = new MemoryChatStorage();
    const data = readHistoryText(JSON.stringify(exported));
    const plan = planImport(data, fresh, false);
    expect(plan.takesOver).toBe(true);
    await target.importHistory(data, 60);
    let sent: string[] = [];
    const b = new Messenger({
      storage: target, profile: plan.profile, room: "XYZ789",
      transport: { isOpen: (p) => p === "pBob", send: (_p, d) => { sent.push(d); return true; } },
    });
    await b.init();
    expect(b.getMessages(conv).map((m) => m.text)).toEqual(["see you later"]);
    // A backup must not make this device send anything until the user reviews it.
    b.receive("pBob", JSON.stringify({ v: 1, kind: "hello", room: "XYZ789", sender: "bob", id: "h", ts: 1, conversationId: "", nick: "Bob", avatar: "" }));
    expect(b.getMessages(conv)[0]?.state).toBe("failed");
    expect(sent.some(d => JSON.parse(d).kind === "msg")).toBe(false);
    await b.retry(waiting.id);
    expect(sent.map((d) => JSON.parse(d)).some((f) => f.kind === "msg" && f.id === waiting.id)).toBe(true);
    sent = [];
    a.dispose();
    b.dispose();
  });
});

describe("moving between devices", () => {
  const SECRET = "0123456789abcdef0123456789abcdef";

  it("reads the secret only from the fragment", () => {
    expect(moveSecretFromHash(`#move=${SECRET}`)).toBe(SECRET);
    expect(moveSecretFromHash("#move=short")).toBeNull();
    expect(moveSecretFromHash("#move=<script>aaaaaaaaaaaaaaaaaaaa")).toBeNull();
    const link = moveUrl("https://192.168.1.5:8443/?room=ABC234", SECRET);
    expect(link).toBe(`https://192.168.1.5:8443/?room=ABC234#move=${SECRET}`);
    expect(new URL(link).search).toBe("?room=ABC234"); // the server never sees the secret
  });

  it("validates frames", () => {
    expect(isMoveFrame(JSON.stringify({ v: 1, kind: "move-request", secret: SECRET }))).toBe(true);
    expect(isMoveFrame(JSON.stringify({ v: 1, kind: "msg", text: '"kind":"move-request"' }))).toBe(false);
    expect(parseMoveFrame(JSON.stringify({ v: 1, kind: "move-request", secret: "x" }))).toBeNull();
    expect(parseMoveFrame(JSON.stringify({ v: 1, kind: "move-start", id: "t", chars: 10, chunks: 2, sha256: "a".repeat(64) }))).toBeNull();
    expect(parseMoveFrame(JSON.stringify({ v: 1, kind: "move-start", id: "t", chars: 10, chunks: 1, sha256: "a".repeat(64) }))).not.toBeNull();
    expect(parseMoveFrame(JSON.stringify({ v: 1, kind: "move-chunk", id: "t", index: 0, data: "x".repeat(MOVE_CHUNK_CHARS + 1) }))).toBeNull();
    expect(parseMoveFrame("[1]")).toBeNull();
  });

  function wire(options: { apply?: (text: string) => Promise<string>; text?: string; tamper?: (f: MoveFrame) => MoveFrame } = {}) {
    const text = options.text ?? JSON.stringify({ payload: "é".repeat(MOVE_CHUNK_CHARS * 2 + 7) });
    let receiver!: MoveReceiver;
    const imported: string[] = [];
    const sender = new MoveSender({
      transport: {
        send: (peer, data) => {
          let frame = parseMoveFrame(data)!;
          if (options.tamper) frame = options.tamper(frame);
          queueMicrotask(() => receiver.receive(peer === "pNew" ? "pOld" : peer, frame));
          return true;
        },
        waitForDrain: async () => {},
      },
      bundle: async () => text,
    });
    const other = { requests: 0 };
    receiver = new MoveReceiver({
      secret: sender.secret,
      transport: {
        send: (peer, data) => {
          const frame = parseMoveFrame(data)!;
          if (peer === "pOld") queueMicrotask(() => sender.receive("pNew", frame));
          else other.requests += 1;
          return true;
        },
        waitForDrain: async () => {},
      },
      apply: options.apply ?? (async (t) => { imported.push(t); return "Added 1 chat."; }),
    });
    return { sender, receiver, imported, text, other };
  }

  const settle = async (done: () => boolean) => { for (let i = 0; i < 500 && !done(); i++) await new Promise((r) => setTimeout(r, 2)); };

  it("sends the history to the device with the secret, once", async () => {
    const { sender, receiver, imported, text, other } = wire();
    receiver.handlePeerOpen("pSomeoneElse");
    receiver.handlePeerOpen("pOld");
    receiver.handlePeerOpen("pOld"); // asked once per peer
    await settle(() => sender.state.phase === "done");
    expect(receiver.state).toMatchObject({ phase: "done", summary: "Added 1 chat." });
    expect(imported).toEqual([text]);
    expect(other.requests).toBe(1); // asked, but only the old device answers
    // Single use: a second request with the same secret gets nothing.
    sender.receive("pThief", { v: 1, kind: "move-request", secret: sender.secret });
    expect(sender.state.phase).toBe("done");
  });

  it("ignores a wrong secret and stops after ten minutes", async () => {
    let clock = 0;
    const sender = new MoveSender({ transport: { send: () => true, waitForDrain: async () => {} }, bundle: async () => "{}", now: () => clock });
    sender.receive("p", { v: 1, kind: "move-request", secret: "f".repeat(32) });
    expect(sender.state.phase).toBe("waiting");
    clock = 10 * 60_000 + 1;
    sender.receive("p", { v: 1, kind: "move-request", secret: sender.secret });
    await settle(() => sender.state.phase !== "waiting");
    expect(sender.state.phase).toBe("expired");
  });

  it("refuses damaged history and reports the import's refusal to the old device", async () => {
    const damaged = wire({ tamper: (f) => (f.kind === "move-chunk" && f.index === 1 ? { ...f, data: f.data.replace("é", "e") } : f) });
    damaged.receiver.handlePeerOpen("pOld");
    await settle(() => damaged.sender.state.phase === "failed");
    expect(damaged.receiver.state.error).toMatch(/damaged/);
    expect(damaged.imported).toEqual([]);

    const refused = wire({ apply: async () => { throw new Error("This browser already has chats of its own."); } });
    refused.receiver.handlePeerOpen("pOld");
    await settle(() => refused.sender.state.phase === "failed");
    expect(refused.sender.state.error).toBe("This browser already has chats of its own.");
    expect(refused.receiver.state).toMatchObject({ phase: "failed", error: "This browser already has chats of its own." });
  });

  it("fails cleanly when either device leaves mid-move", async () => {
    const sender = new MoveSender({ transport: { send: () => true, waitForDrain: () => new Promise(() => {}) }, bundle: async () => "x".repeat(MOVE_CHUNK_CHARS * 40) });
    sender.receive("pNew", { v: 1, kind: "move-request", secret: sender.secret });
    await settle(() => sender.state.phase === "sending");
    sender.handlePeerClose("pNew");
    expect(sender.state).toMatchObject({ phase: "failed", error: "the other device left before the move finished" });

    const receiver = new MoveReceiver({ secret: sender.secret, transport: { send: () => true, waitForDrain: async () => {} }, apply: async () => "" });
    receiver.handlePeerOpen("pOld");
    receiver.receive("pOld", { v: 1, kind: "move-start", id: "t", chars: 20, chunks: 1, sha256: "a".repeat(64) });
    receiver.handlePeerClose("pOld");
    expect(receiver.state.phase).toBe("failed");
    // A start from a peer it never asked is ignored.
    const other = new MoveReceiver({ secret: sender.secret, transport: { send: () => true, waitForDrain: async () => {} }, apply: async () => "" });
    other.receive("pStranger", { v: 1, kind: "move-start", id: "t", chars: 20, chunks: 1, sha256: "a".repeat(64) });
    expect(other.state.phase).toBe("looking");
  });
});
