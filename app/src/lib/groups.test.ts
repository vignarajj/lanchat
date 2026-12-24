import { describe, expect, it } from "vitest";
import { GroupManager, INVITES_PER_WINDOW } from "./groups.ts";
import { GroupFileManager, OFFERS_WAITING_MAX } from "./group-files.ts";
import { MemoryChatStorage } from "./storage-memory.ts";
import type { FileSource } from "./files.ts";
import type { Profile } from "./profile.ts";
import { sha256Hex } from "./wire.ts";

async function waitFor(predicate: () => boolean, timeout = 5_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeout) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

class TestFile implements FileSource {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
  constructor(name: string, bytes: Uint8Array, type = "application/octet-stream") {
    this.name = name;
    this.bytes = bytes;
    this.type = type;
  }
  get size(): number {
    return this.bytes.length;
  }
  async arrayBuffer(): Promise<ArrayBuffer> {
    return this.bytes.slice().buffer;
  }
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> } {
    const part = this.bytes.slice(start, end);
    return { arrayBuffer: async () => part.buffer };
  }
}

function blobOf(bytes: Uint8Array): Blob {
  return new Blob([Uint8Array.from(bytes).buffer]);
}

function pattern(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) bytes[i] = (i * 31 + 7) % 256;
  return bytes;
}

interface Peer {
  profile: Profile;
  storage: MemoryChatStorage;
  groups: GroupManager;
  files: GroupFileManager;
}

function mesh(
  count: number,
  options: { slowPeer?: number; slowAfter?: number; offerTtlMs?: number[]; throttlePeer?: number; slowMs?: number } = {},
) {
  const profiles: Profile[] = Array.from({ length: count }, (_, i) => ({
    id: `profile-${i}`,
    nick: `P${i}`,
    avatar: "",
    createdAt: 0,
    updatedAt: 0,
  }));
  const peers: Peer[] = [];
  const slowPeer = options.slowPeer ?? -1;
  let blocked = false;
  const offline = new Set<number>();
  // throttlePeer: a link that drains, but slower than the author sends.
  let throttleTick = 0;

  const peerIdFor = (index: number) => `p${index}`;
  const indexForProfile = (profileId: string) => profiles.findIndex((p) => p.id === profileId);

  for (let i = 0; i < count; i++) {
    const storage = new MemoryChatStorage();
    const transport = {
      isOpen: (peerId: string) => !offline.has(i) && !offline.has(Number(peerId.slice(1))),
      send: (peerId: string, data: string | ArrayBuffer) => {
        const target = Number(peerId.slice(1));
        const targetPeer = peers[target];
        if (!targetPeer || offline.has(i) || offline.has(target)) return false;
        if (typeof data === "string") {
          targetPeer.groups.receive(peerIdFor(i), data);
          targetPeer.files.receive(peerIdFor(i), data);
        } else {
          targetPeer.files.receive(peerIdFor(i), data);
        }
        return true;
      },
      peerIdForProfile: (profileId: string) => {
        const index = indexForProfile(profileId);
        return index >= 0 ? peerIdFor(index) : undefined;
      },
      peerProfileId: (peerId: string) => profiles[Number(peerId.slice(1))]?.id,
      peerInfo: (profileId: string) => {
        const profile = profiles[indexForProfile(profileId)];
        return profile ? { nick: profile.nick, avatar: profile.avatar } : undefined;
      },
      bufferedAmount: (peerId: string) => {
        if (blocked && Number(peerId.slice(1)) === slowPeer) return 8 * 1024 * 1024;
        if (Number(peerId.slice(1)) === options.throttlePeer && throttleTick++ % 2 === 0) return 1024 * 1024;
        return 0;
      },
      waitForDrain: (peerId: string) => {
        if (blocked && Number(peerId.slice(1)) === slowPeer) return new Promise<void>(() => {});
        if (Number(peerId.slice(1)) === options.throttlePeer) return new Promise<void>((r) => setTimeout(r, 3));
        return Promise.resolve();
      },
      maxMessageSize: () => 0,
    };
    const groups = new GroupManager({
      storage,
      profile: profiles[i]!,
      room: "ABC234",
      transport,
      now: () => Date.now(),
      typingTtlMs: 50,
    });
    const files = new GroupFileManager({
      storage,
      profile: profiles[i]!,
      room: "ABC234",
      transport,
      getGroup: (id) => groups.getGroup(id),
      now: () => Date.now(),
      stallMs: 500,
      offerTtlMs: options.offerTtlMs?.[i],
      slowMs: options.slowMs ?? 200,
      yield: () => Promise.resolve(),
    });
    peers.push({ profile: profiles[i]!, storage, groups, files });
  }
  return {
    peers,
    profiles,
    setOffline: (index: number, away: boolean) => { if (away) offline.add(index); else offline.delete(index); },
    blockSlow: () => { blocked = true; },
    unblockSlow: () => { blocked = false; },
  };
}

describe("GroupManager", () => {
  it("keeps a failed group send out of delivery and catch-up, even if a member reconnects mid-write", async () => {
    const { peers } = mesh(2);
    const sender = peers[0]!, receiver = peers[1]!;
    const group = await sender.groups.createGroup("Workshop", [receiver.profile.id]);
    await sender.groups.setDraft(group.id, "draft");
    const before = group.lastPreview;
    const save = sender.storage.saveGroupMessage.bind(sender.storage);
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    sender.storage.saveGroupMessage = async () => {
      await pending;
      throw new Error("storage full");
    };
    const sending = sender.groups.sendText(group.id, "draft");
    sender.groups.handlePeerOpen(receiver.profile.id);
    receiver.groups.handlePeerOpen(sender.profile.id);
    expect(receiver.groups.getMessages(group.id).filter((m) => !m.system)).toHaveLength(0);
    release();
    await expect(sending).rejects.toThrow(/storage/i);
    expect(group.draft).toBe("draft");
    expect(group.lastPreview).toBe(before);
    sender.groups.handlePeerOpen(receiver.profile.id);
    expect(sender.groups.getMessages(group.id).filter((m) => !m.system)).toHaveLength(0);
    expect(receiver.groups.getMessages(group.id).filter((m) => !m.system)).toHaveLength(0);
    sender.storage.saveGroupMessage = save;
    const retry = await sender.groups.sendText(group.id, "draft");
    await waitFor(() => retry.state === "delivered");
    expect(receiver.groups.getMessages(group.id).filter((m) => !m.system)).toHaveLength(1);
  });

  it("acknowledges a duplicated incoming group message only after a successful write", async () => {
    const { peers } = mesh(2);
    const sender = peers[0]!, receiver = peers[1]!;
    const group = await sender.groups.createGroup("Workshop", [receiver.profile.id]);
    const initialUnread = receiver.groups.getGroup(group.id)!.unread;
    const save = receiver.storage.saveGroupMessage.bind(receiver.storage);
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    receiver.storage.saveGroupMessage = async () => {
      await pending;
      throw new Error("storage full");
    };
    const sent = await sender.groups.sendText(group.id, "Important");
    sender.groups.handlePeerOpen(receiver.profile.id);
    expect(sent.receipts?.[receiver.profile.id]).toBe("pending");
    release();
    await waitFor(() => receiver.groups.getGroup(group.id)?.unread === initialUnread);
    expect(receiver.groups.getMessages(group.id).some((m) => m.id === sent.id)).toBe(false);
    expect(await receiver.storage.getMessage(sent.id)).toBeUndefined();
    receiver.storage.saveGroupMessage = save;
    sender.groups.handlePeerOpen(receiver.profile.id);
    await waitFor(() => sent.state === "delivered");
    expect((await receiver.storage.getMessage(sent.id))?.text).toBe("Important");
    expect(receiver.groups.getGroup(group.id)?.unread).toBe(initialUnread + 1);
  });

  it("makes a group of three that every member has, with the maker only as the one who started it", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Weekend", ["profile-1", "profile-2"]);
    expect(group.members.map((m) => m.profileId)).toEqual(["profile-0", "profile-1", "profile-2"]);
    expect(group.hostId).toBe("profile-0");
    await waitFor(() => peers[1]!.groups.getGroup(group.id) !== undefined);
    await waitFor(() => peers[2]!.groups.getGroup(group.id) !== undefined);
    expect(peers[1]!.groups.getGroup(group.id)?.state).toBe("active");
    expect(peers[2]!.groups.getMessages(group.id).length).toBe(1); // created system event
  });

  it("takes one other person, and refuses only the 101st member, in words that name no number", async () => {
    const { peers } = mesh(101);
    const pair = await peers[0]!.groups.createGroup("Two", ["profile-1"]);
    expect(pair.members.length).toBe(2);
    await expect(peers[0]!.groups.createGroup("Nobody", [])).rejects.toThrow("at least one other");
    const others = Array.from({ length: 99 }, (_, i) => `profile-${i + 1}`);
    const full = await peers[0]!.groups.createGroup("Everyone", others);
    expect(full.members.length).toBe(100);
    await waitFor(() => peers[99]!.groups.getGroup(full.id) !== undefined);
    const tooMany = [...others, "profile-100"];
    const refusal = await peers[0]!.groups.createGroup("One more", tooMany).catch((e: Error) => e);
    expect(refusal).toBeInstanceOf(Error);
    expect((refusal as Error).message).toBe("This group can't take more people.");
    expect((refusal as Error).message).not.toMatch(/\d/);
  });

  it("sends 100 messages from every peer straight to the others, with no duplicates and no relay", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Load", ["profile-1", "profile-2"]);
    for (let i = 0; i < peers.length; i++) {
      const peer = peers[i]!;
      for (let n = 0; n < 100; n++) {
        await peer.groups.sendText(group.id, `p${i}-${n}`);
      }
    }
    await waitFor(() => {
      return peers.every((peer) => {
        const messages = peer.groups.getMessages(group.id).filter((m) => !m.system);
        return messages.length === 300 && messages.every((m) => m.state === "delivered");
      });
    }, 15_000);
    for (const peer of peers) {
      const messages = peer.groups.getMessages(group.id).filter((m) => !m.system);
      expect(new Set(messages.map((m) => m.id)).size).toBe(300);
      // What one person wrote stays in the order they wrote it.
      for (let i = 0; i < peers.length; i++) {
        const own = messages.filter((m) => m.authorId === `profile-${i}`).map((m) => m.text);
        expect(own).toEqual(Array.from({ length: 100 }, (_, n) => `p${i}-${n}`));
      }
    }
  }, 20_000);

  it("sends stickers from a member to everyone", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Stickers", ["profile-1", "profile-2"]);
    await waitFor(() => peers[1]!.groups.getGroup(group.id) !== undefined);
    const custom = { pack: "custom", id: "mine-1", data: "data:image/png;base64,iVBORw0KGgo=" };
    const fromMember = await peers[1]!.groups.sendSticker(group.id, custom);
    const fromMaker = await peers[0]!.groups.sendSticker(group.id, { pack: "faces", id: "happy" });
    await waitFor(() =>
      peers.every((peer) => peer.groups.getMessages(group.id).filter((m) => m.sticker).length === 2),
    );
    for (const peer of peers) {
      const byId = new Map(peer.groups.getMessages(group.id).map((m) => [m.id, m]));
      expect(byId.get(fromMember.id)?.sticker).toEqual(custom);
      expect(byId.get(fromMaker.id)?.sticker).toEqual({ pack: "faces", id: "happy" });
      expect(byId.get(fromMember.id)?.text).toBe("");
    }
    expect(peers[2]!.groups.getGroup(group.id)?.lastPreview).toBe("Sticker");
    await expect(peers[1]!.groups.sendSticker(group.id, { pack: "custom", id: "x" })).rejects.toThrow("invalid sticker");
  });

  it("sends link cards from a member to everyone", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Links", ["profile-1", "profile-2"]);
    await waitFor(() => peers[1]!.groups.getGroup(group.id) !== undefined);
    const link = { url: "https://example.org/", title: "Example", site: "example.org" };
    const sent = await peers[1]!.groups.sendText(group.id, "read https://example.org/", { link });
    await waitFor(() => peers.every((peer) => peer.groups.getMessages(group.id).some((m) => m.id === sent.id)));
    for (const peer of peers) {
      expect(peer.groups.getMessages(group.id).find((m) => m.id === sent.id)?.link).toEqual(link);
    }
    await expect(peers[1]!.groups.sendText(group.id, "x", { link: { url: "ftp://example.org/" } })).rejects.toThrow("invalid link card");
  });

  it("sends a very long message in pieces and shows it whole to every member, once", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Long", ["profile-1", "profile-2"]);
    const long = Array.from({ length: 30_000 }, (_, i) => `row ${i} 😀`).join("\n");
    const sent = await peers[1]!.groups.sendText(group.id, long);
    await waitFor(() => peers[1]!.groups.getMessages(group.id).find((m) => m.id === sent.id)?.state === "delivered");
    for (const i of [0, 2]) {
      const got = peers[i]!.groups.getMessages(group.id).filter((m) => m.id === sent.id);
      expect(got.length).toBe(1);
      expect(got[0]!.text).toBe(long);
    }
  });

  it("tracks delivery for each recipient", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Receipts", ["profile-1", "profile-2"]);
    const message = await peers[1]!.groups.sendText(group.id, "hello group");
    await waitFor(() => peers[1]!.groups.getMessages(group.id).find((m) => m.id === message.id)?.state === "delivered");
    const stored = peers[1]!.groups.getMessages(group.id).find((m) => m.id === message.id)!;
    expect(stored.receipts).toEqual({ "profile-0": "delivered", "profile-2": "delivered" });
  });

  it("carries on when the one who made the group is away, and brings them up to date when they are back", async () => {
    const { peers, setOffline } = mesh(3);
    const group = await peers[0]!.groups.createGroup("No relay", ["profile-1", "profile-2"]);
    await waitFor(() => peers[2]!.groups.getGroup(group.id) !== undefined);
    setOffline(0, true);
    const hi = await peers[1]!.groups.sendText(group.id, "while you were gone");
    await waitFor(() => peers[2]!.groups.getMessages(group.id).some((m) => m.id === hi.id));
    expect(peers[1]!.groups.getGroup(group.id)?.state).toBe("active");
    // Two of three have it: sent, not yet delivered to everyone.
    expect(peers[1]!.groups.getMessages(group.id).find((m) => m.id === hi.id)?.state).toBe("sent");
    expect(peers[0]!.groups.getMessages(group.id).some((m) => m.id === hi.id)).toBe(false);

    setOffline(0, false);
    peers[1]!.groups.handlePeerOpen("profile-0");
    await waitFor(() => peers[0]!.groups.getMessages(group.id).some((m) => m.id === hi.id));
    await waitFor(() => peers[1]!.groups.getMessages(group.id).find((m) => m.id === hi.id)?.state === "delivered");
  });

  it("keeps a message for a group where nobody is connected, until someone is", async () => {
    const { peers, setOffline } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Alone", ["profile-1", "profile-2"]);
    await waitFor(() => peers[2]!.groups.getGroup(group.id) !== undefined);
    setOffline(0, true);
    const note = await peers[0]!.groups.sendText(group.id, "anyone?");
    expect(peers[0]!.groups.getMessages(group.id).find((m) => m.id === note.id)?.state).toBe("queued");
    setOffline(0, false);
    peers[0]!.groups.handlePeerOpen("profile-1");
    await waitFor(() => peers[1]!.groups.getMessages(group.id).some((m) => m.id === note.id));
    expect(peers[0]!.groups.getMessages(group.id).find((m) => m.id === note.id)?.state).toBe("sent");
    peers[0]!.groups.handlePeerOpen("profile-2");
    await waitFor(() => peers[0]!.groups.getMessages(group.id).find((m) => m.id === note.id)?.state === "delivered");
  });

  it("puts a late message where its author wrote it, and ignores a time that cannot be right", async () => {
    const { peers } = mesh(2);
    const group = await peers[0]!.groups.createGroup("Clocks", ["profile-1"]);
    await peers[1]!.groups.sendText(group.id, "now");
    const frame = (id: string, ts: number) =>
      JSON.stringify({ v: 1, kind: "group-msg", room: "ABC234", conversationId: group.id, sender: "profile-0", via: "profile-0", id, ts, seq: 50, relaySeq: 9, text: id });
    const longAgo = Date.now() - 3_600_000;
    peers[1]!.groups.receive("p0", frame("an hour old", longAgo));
    peers[1]!.groups.receive("p0", frame("from the future", Date.now() + 86_400_000));
    await waitFor(() => peers[1]!.groups.getMessages(group.id).some((m) => m.id === "from the future"));
    const messages = peers[1]!.groups.getMessages(group.id);
    expect(messages.find((m) => m.id === "an hour old")!.ts).toBe(longAgo);
    expect(messages.findIndex((m) => m.id === "an hour old")).toBeLessThan(messages.findIndex((m) => m.text === "now"));
    expect(messages.find((m) => m.id === "from the future")!.ts).toBeLessThan(Date.now() + 5_000);
  });

  it("starts again from stored groups, making an old 'unavailable' one active and leaving ended ones ended", async () => {
    const { peers } = mesh(3);
    const maker = peers[0]!;
    const group = await maker.groups.createGroup("Refresh", ["profile-1", "profile-2"]);
    await maker.groups.sendText(group.id, "before");
    const transport = {
      isOpen: () => true,
      send: () => true,
      peerIdForProfile: () => undefined,
      peerProfileId: () => undefined,
      peerInfo: () => undefined,
      bufferedAmount: () => 0,
      waitForDrain: () => Promise.resolve(),
      maxMessageSize: () => 0,
    };
    const load = async () => {
      const manager = new GroupManager({ storage: maker.storage, profile: maker.profile, room: group.room, transport });
      await manager.init();
      return manager;
    };
    expect((await load()).getGroup(group.id)?.state).toBe("active");
    expect((await load()).getMessages(group.id).some((m) => m.text === "before")).toBe(true);

    await maker.storage.putGroup({ ...(await maker.storage.getGroup(group.id))!, state: "unavailable" });
    expect((await load()).getGroup(group.id)?.state).toBe("active");

    await maker.storage.putGroup({ ...(await maker.storage.getGroup(group.id))!, state: "ended" });
    expect((await load()).getGroup(group.id)?.state).toBe("ended");
  });

  it("shows typing to everyone without storing it", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Typing", ["profile-1", "profile-2"]);
    peers[1]!.groups.notifyTyping(group.id);
    await waitFor(() => peers[2]!.groups.typingNames(group.id).includes("P1"));
    await waitFor(() => !peers[2]!.groups.typingNames(group.id).includes("P1"));
    expect(peers[2]!.storage.messages.size).toBe(1); // only the created event
  });

  it("exports group records and messages", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Export", ["profile-1", "profile-2"]);
    await peers[1]!.groups.sendText(group.id, "export me");
    await waitFor(() => peers[1]!.groups.getMessages(group.id).some((m) => m.text === "export me"));
    const exported = await peers[1]!.storage.exportData();
    expect(exported.groups.map((g) => g.id)).toContain(group.id);
    expect(exported.messages.some((m) => m.text === "export me")).toBe(true);
  });

  it("leaves the group when the chat is removed: the others are told, and it does not come back", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Leaving", ["profile-1", "profile-2"]);
    await waitFor(() => peers[1]!.groups.getGroup(group.id) !== undefined);
    const sent = await peers[0]!.groups.sendText(group.id, "before leaving");
    await waitFor(() => peers[1]!.groups.getMessages(group.id).find((m) => m.id === sent.id)?.state === "delivered");
    await peers[1]!.groups.clearGroup(group.id);
    // Gone from the list and from storage, but a small record keeps it from returning.
    expect(peers[1]!.groups.listGroups().map((g) => g.id)).not.toContain(group.id);
    expect(await peers[1]!.storage.listMessages(group.id)).toEqual([]);
    expect((await peers[1]!.storage.getGroup(group.id))?.state).toBe("left");
    await waitFor(() => peers[0]!.groups.getMessages(group.id).some((m) => m.system && m.text === "P1 left"));
    expect(peers[0]!.groups.getGroup(group.id)?.members.find((m) => m.profileId === "profile-1")?.left).toBe(true);
    // Nothing more is waited for from them.
    const later = await peers[0]!.groups.sendText(group.id, "after they left");
    await waitFor(() => peers[0]!.groups.getMessages(group.id).find((m) => m.id === later.id)?.state === "delivered");
    expect(peers[1]!.groups.getMessages(group.id)).toEqual([]);
    // The group's own invite, sent again, is ignored.
    peers[1]!.groups.receive("p0", JSON.stringify({
      v: 1, kind: "group-invite", room: "ABC234", conversationId: group.id, sender: "profile-0", via: "profile-0",
      id: `invite-${group.id}`, ts: 1, name: "Leaving", hostId: "profile-0", createdAt: 1,
      members: group.members,
    }));
    expect(peers[1]!.groups.listGroups().map((g) => g.id)).not.toContain(group.id);
  });

  it("drops frames from outsiders, from non-members passed on by a member, and forged departures", async () => {
    const { peers } = mesh(4);
    const group = await peers[0]!.groups.createGroup("Closed", ["profile-1", "profile-2"]);
    await waitFor(() => peers[1]!.groups.getGroup(group.id) !== undefined);
    const base = { v: 1, room: "ABC234", conversationId: group.id, ts: Date.now(), seq: 0, relaySeq: 0 };
    // Someone outside the group, with themselves as author.
    peers[1]!.groups.receive("p3", JSON.stringify({ ...base, kind: "group-msg", sender: "profile-3", via: "profile-3", id: "fake", text: "intrude" }));
    // A member passing on something by someone who is not in the group.
    peers[1]!.groups.receive("p0", JSON.stringify({ ...base, kind: "group-msg", sender: "profile-3", via: "profile-0", id: "forged", text: "not a member" }));
    // A member saying that another member left.
    peers[1]!.groups.receive("p0", JSON.stringify({ ...base, kind: "group-system", sender: "profile-0", via: "profile-0", id: "gone", event: "member-left", subjectId: "profile-2", text: "P2 left" }));
    // An outsider's list of what they hold.
    peers[1]!.groups.receive("p3", JSON.stringify({ ...base, kind: "group-have", sender: "profile-3", via: "profile-3", id: "h", have: [], left: [] }));
    const messages = peers[1]!.groups.getMessages(group.id);
    expect(messages.some((m) => ["fake", "forged", "gone"].includes(m.id))).toBe(false);
    expect(peers[1]!.groups.getGroup(group.id)?.members.find((m) => m.profileId === "profile-2")?.left).toBeUndefined();
  });
});

describe("GroupManager name, picture and description", () => {
  const photo = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
  const infoOf = (peer: Peer, id: string) => {
    const g = peer.groups.getGroup(id)!;
    return { name: g.name, photo: g.photo, about: g.about };
  };

  it("lets any member change them, for everyone, and says so in the chat", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Old name", ["profile-1", "profile-2"]);
    await waitFor(() => peers[2]!.groups.getGroup(group.id) !== undefined);
    await peers[1]!.groups.updateInfo(group.id, { name: "New name", photo, about: "Weekend plans" });
    await waitFor(() => peers[2]!.groups.getGroup(group.id)?.name === "New name");
    for (const peer of peers) expect(infoOf(peer, group.id)).toEqual({ name: "New name", photo, about: "Weekend plans" });
    const notice = peers[0]!.groups.getMessages(group.id).find((m) => m.system && /renamed/.test(m.text));
    expect(notice?.text).toBe("P1 renamed the group to “New name”. P1 changed the group picture. P1 changed the group description");
    expect(peers[1]!.groups.getMessages(group.id).some((m) => m.system && m.text.startsWith("You renamed"))).toBe(true);
  });

  it("settles on the later change when two people change it at once", async () => {
    const { peers, setOffline } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Start", ["profile-1", "profile-2"]);
    await waitFor(() => peers[2]!.groups.getGroup(group.id) !== undefined);
    setOffline(2, true);
    await peers[0]!.groups.updateInfo(group.id, { about: "first" });
    await new Promise((r) => setTimeout(r, 5));
    await peers[1]!.groups.updateInfo(group.id, { about: "second" });
    setOffline(2, false);
    // The one who was away is told by each; whichever order, the later change stands.
    peers[1]!.groups.handlePeerOpen("profile-2");
    peers[0]!.groups.handlePeerOpen("profile-2");
    peers[2]!.groups.handlePeerOpen("profile-0");
    await waitFor(() => peers[2]!.groups.getGroup(group.id)?.about === "second");
    expect(infoOf(peers[0]!, group.id).about).toBe("second");
  });

  it("catches a returning member up and clears a picture or description when asked", async () => {
    const { peers, setOffline } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Away", ["profile-1", "profile-2"]);
    await waitFor(() => peers[2]!.groups.getGroup(group.id) !== undefined);
    await peers[0]!.groups.updateInfo(group.id, { photo, about: "x" });
    setOffline(2, true);
    await peers[0]!.groups.updateInfo(group.id, { photo: "", about: "" });
    await waitFor(() => peers[1]!.groups.getGroup(group.id)?.photo === undefined);
    setOffline(2, false);
    peers[1]!.groups.handlePeerOpen("profile-2");
    await waitFor(() => peers[2]!.groups.getGroup(group.id)?.photo === undefined && peers[2]!.groups.getGroup(group.id)?.about === undefined);
  });

  it("refuses a bad picture, a blank name and a long description, and ignores outsiders", async () => {
    const { peers } = mesh(4);
    const group = await peers[0]!.groups.createGroup("Rules", ["profile-1", "profile-2"]);
    await waitFor(() => peers[1]!.groups.getGroup(group.id) !== undefined);
    await expect(peers[0]!.groups.updateInfo(group.id, { photo: "javascript:alert(1)" })).rejects.toThrow("picture");
    await expect(peers[0]!.groups.updateInfo(group.id, { name: "  " })).rejects.toThrow("name");
    await expect(peers[0]!.groups.updateInfo(group.id, { about: "a".repeat(501) })).rejects.toThrow("long");
    const frame = JSON.stringify({ v: 1, kind: "group-info", room: "ABC234", conversationId: group.id, sender: "profile-3", via: "profile-3", id: "i", ts: 1, name: "Hijacked", photo: "", about: "", infoAt: Date.now() + 10, infoBy: "profile-3" });
    peers[1]!.groups.receive("p3", frame);
    // And a member speaking in another member's name.
    const forged = JSON.stringify({ v: 1, kind: "group-info", room: "ABC234", conversationId: group.id, sender: "profile-0", via: "profile-0", id: "j", ts: 1, name: "Forged", photo: "", about: "", infoAt: Date.now() + 10, infoBy: "profile-2" });
    peers[1]!.groups.receive("p0", forged);
    expect(peers[1]!.groups.getGroup(group.id)?.name).toBe("Rules");
  });

  it("gives a member who never had the group its current name and picture", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Before", ["profile-1", "profile-2"]);
    await waitFor(() => peers[2]!.groups.getGroup(group.id) !== undefined);
    await peers[0]!.groups.updateInfo(group.id, { name: "After", photo });
    await peers[2]!.groups.clearAll();
    peers[0]!.groups.handlePeerOpen("profile-2");
    await waitFor(() => peers[2]!.groups.getGroup(group.id) !== undefined);
    expect(infoOf(peers[2]!, group.id)).toEqual({ name: "After", photo, about: undefined });
  });
});

describe("GroupManager catching up", () => {
  /** Both ends of a link that has just opened, as the session does when the greeting arrives. */
  const connect = (peers: Peer[], a: number, b: number) => {
    peers[a]!.groups.handlePeerOpen(`profile-${b}`);
    peers[b]!.groups.handlePeerOpen(`profile-${a}`);
  };
  const has = (peer: Peer, groupId: string, text: string) => peer.groups.getMessages(groupId).some((m) => m.text === text);

  it.each([20, 50, 100])("converges after concurrent sends with one of %i members offline", async (count) => {
    const { peers, setOffline } = mesh(count);
    const group = await peers[0]!.groups.createGroup("Load", peers.slice(1).map((p) => p.profile.id));
    await waitFor(() => peers.every((p) => !!p.groups.getGroup(group.id)));
    const away = count - 1;
    const online = peers.slice(0, away);
    const rows = (p: Peer) => p.groups.getMessages(group.id).filter((m) => !m.system);
    setOffline(away, true);
    const sent = await Promise.all(online.map((p) => p.groups.sendText(group.id, "hello " + p.profile.id)));
    await waitFor(() => online.every((p) => rows(p).length === sent.length), 10_000);
    expect(rows(peers[away]!)).toHaveLength(0);

    setOffline(away, false);
    for (let i = 0; i < away; i++) connect(peers, away, i);
    await waitFor(() => online.every((p, i) =>
      p.groups.getMessages(group.id).some((m) => m.id === sent[i]!.id && m.state === "delivered")
    ), 15_000);
    const expected = sent.map((m) => [m.id, m.authorId, m.text]).sort();
    for (const peer of peers) {
      expect(rows(peer).map((m) => [m.id, m.authorId, m.text]).sort()).toEqual(expected);
    }
  }, 40_000);

  it("gets what was missed from a member who has it, with the author gone", async () => {
    const { peers, setOffline } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Catch up", ["profile-1", "profile-2"]);
    await waitFor(() => peers[2]!.groups.getGroup(group.id) !== undefined);
    setOffline(2, true);
    const missed = await peers[0]!.groups.sendText(group.id, "you missed this");
    await waitFor(() => has(peers[1]!, group.id, "you missed this"));
    setOffline(0, true); // the author goes too
    setOffline(2, false);
    connect(peers, 1, 2);
    await waitFor(() => has(peers[2]!, group.id, "you missed this"));
    const copy = peers[2]!.groups.getMessages(group.id).find((m) => m.id === missed.id)!;
    expect(copy.authorId).toBe("profile-0");
    expect(copy.ts).toBe(missed.ts); // where the author wrote it, not when it arrived

    // The author, back, is told it arrived.
    setOffline(0, false);
    connect(peers, 0, 2);
    await waitFor(() => peers[0]!.groups.getMessages(group.id).find((m) => m.id === missed.id)?.state === "delivered");
  });

  it("shows a message once when two members both send it", async () => {
    const { peers, setOffline } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Twice", ["profile-1", "profile-2"]);
    await waitFor(() => peers[2]!.groups.getGroup(group.id) !== undefined);
    setOffline(2, true);
    await peers[0]!.groups.sendText(group.id, "only once");
    await waitFor(() => has(peers[1]!, group.id, "only once"));
    setOffline(2, false);
    connect(peers, 0, 2);
    connect(peers, 1, 2);
    await waitFor(() => has(peers[2]!, group.id, "only once"));
    await new Promise((r) => setTimeout(r, 30));
    expect(peers[2]!.groups.getMessages(group.id).filter((m) => m.text === "only once").length).toBe(1);
  });

  it("gives a member the group itself when they never got it, then what was said", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Late invite", ["profile-1", "profile-2"]);
    await peers[0]!.groups.sendText(group.id, "first");
    await waitFor(() => has(peers[2]!, group.id, "first"));
    await peers[2]!.groups.clearAll(); // as if the invite had never arrived
    expect(peers[2]!.groups.getGroup(group.id)).toBeUndefined();
    connect(peers, 0, 2);
    await waitFor(() => peers[2]!.groups.getGroup(group.id) !== undefined);
    await waitFor(() => has(peers[2]!, group.id, "first"));
  });

  it("sends only the latest of a long chat", async () => {
    const { peers } = mesh(2);
    const group = await peers[0]!.groups.createGroup("Long", ["profile-1"]);
    for (let i = 0; i < 520; i++) await peers[0]!.groups.sendText(group.id, `m${i}`);
    await peers[1]!.groups.clearAll();
    connect(peers, 0, 1);
    await waitFor(() => peers[1]!.groups.getMessages(group.id).filter((m) => !m.system).length >= 500);
    await new Promise((r) => setTimeout(r, 30));
    const got = peers[1]!.groups.getMessages(group.id).filter((m) => !m.system);
    expect(got.length).toBe(500);
    expect(got.some((m) => m.text === "m519")).toBe(true);
    expect(got.some((m) => m.text === "m0")).toBe(false);
  });

  it("tells a member who was away that someone left", async () => {
    const { peers, setOffline } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Departures", ["profile-1", "profile-2"]);
    await waitFor(() => peers[2]!.groups.getGroup(group.id) !== undefined);
    setOffline(2, true);
    await peers[1]!.groups.clearGroup(group.id);
    await waitFor(() => peers[0]!.groups.getGroup(group.id)?.members.find((m) => m.profileId === "profile-1")?.left === true);
    setOffline(2, false);
    connect(peers, 0, 2);
    await waitFor(() => peers[2]!.groups.getGroup(group.id)?.members.find((m) => m.profileId === "profile-1")?.left === true);
    expect(peers[2]!.groups.getMessages(group.id).some((m) => m.system && m.text === "P1 left")).toBe(true);
  });

  it("does not bring a group back for someone who left it", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Gone", ["profile-1", "profile-2"]);
    await waitFor(() => peers[1]!.groups.getGroup(group.id) !== undefined);
    await peers[1]!.groups.clearGroup(group.id);
    await peers[0]!.groups.sendText(group.id, "after");
    connect(peers, 0, 1);
    connect(peers, 2, 1);
    await new Promise((r) => setTimeout(r, 30));
    expect(peers[1]!.groups.listGroups().map((g) => g.id)).not.toContain(group.id);
    expect(peers[1]!.groups.getMessages(group.id)).toEqual([]);
  });
});

describe("GroupFileManager", () => {
  const settled = (peer: Peer, id: string) => peer.files.record(id)?.state;

  it("holds a group file to the admin's limit at the author and at a recipient", async () => {
    const MIB = 1024 * 1024;
    const bytes = pattern(1000);
    const author = mesh(3);
    const a = await author.peers[0]!.groups.createGroup("Limit", ["profile-1", "profile-2"]);
    await waitFor(() => author.peers[1]!.groups.getGroup(a.id) !== undefined);
    author.peers[1]!.files.setMaxBytes(500);
    await expect(author.peers[1]!.files.sendFile(a.id, new TestFile("f.bin", bytes), blobOf(bytes))).rejects.toThrow("limit");

    const member = mesh(3);
    const m = await member.peers[0]!.groups.createGroup("Limit", ["profile-1", "profile-2"]);
    await waitFor(() => member.peers[2]!.groups.getGroup(m.id) !== undefined);
    member.peers[2]!.files.setMaxBytes(500);
    const sent = await member.peers[0]!.files.sendFile(m.id, new TestFile("f.bin", bytes), blobOf(bytes));
    await waitFor(() => member.peers[0]!.files.record(sent.id)?.groupRecipients?.["profile-2"] === "declined");
    await waitFor(() => member.peers[1]!.files.record(sent.id) !== undefined);

    // Raising it cannot lift the group's own 25 MiB.
    member.peers[0]!.files.setMaxBytes(500 * MIB);
    const huge: FileSource = {
      name: "huge.bin",
      type: "application/octet-stream",
      size: 25 * MIB + 1,
      arrayBuffer: async () => new ArrayBuffer(0),
      slice: () => ({ arrayBuffer: async () => new ArrayBuffer(0) }),
    };
    await expect(member.peers[0]!.files.sendFile(m.id, huge)).rejects.toThrow();
  });

  it("delivers a file only to the members who accept it", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Files", ["profile-1", "profile-2"]);
    const bytes = pattern(200_000);
    const record = await peers[0]!.files.sendFile(group.id, new TestFile("a.bin", bytes), blobOf(bytes));
    await waitFor(() => settled(peers[1]!, record.id) === "waiting");
    await waitFor(() => settled(peers[2]!, record.id) === "waiting");
    await peers[1]!.files.accept(record.id);
    await peers[2]!.files.decline(record.id);
    await waitFor(() => settled(peers[0]!, record.id) === "complete");
    await waitFor(() => settled(peers[1]!, record.id) === "complete");
    expect(settled(peers[2]!, record.id)).toBe("declined");
    const stored = await peers[1]!.storage.getFile(record.id);
    expect(await sha256Hex(await stored!.blob!.arrayBuffer())).toBe(await sha256Hex(bytes));
    expect((await peers[2]!.storage.getFile(record.id))?.blob).toBeUndefined();
    expect(peers[0]!.files.record(record.id)?.groupRecipients).toMatchObject({ "profile-1": "complete", "profile-2": "declined" });
  });

  it("keeps a received or declined file as it was when its sender goes away", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Files", ["profile-1", "profile-2"]);
    const bytes = pattern(40_000);
    const record = await peers[0]!.files.sendFile(group.id, new TestFile("a.bin", bytes), blobOf(bytes));
    await waitFor(() => settled(peers[1]!, record.id) === "waiting");
    await waitFor(() => settled(peers[2]!, record.id) === "waiting");
    await peers[1]!.files.accept(record.id);
    await peers[2]!.files.decline(record.id);
    await waitFor(() => settled(peers[0]!, record.id) === "complete");
    await waitFor(() => settled(peers[1]!, record.id) === "complete");

    peers[1]!.files.handlePeerClose("profile-0");
    peers[2]!.files.handlePeerClose("profile-0");
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(settled(peers[1]!, record.id)).toBe("complete");
    expect((await peers[1]!.storage.getFile(record.id))?.state).toBe("complete");
    expect(settled(peers[2]!, record.id)).toBe("declined");
  });

  it("goes from any member straight to the others, with the one who made the group away", async () => {
    const { peers, setOffline } = mesh(4);
    const group = await peers[0]!.groups.createGroup("Direct", ["profile-1", "profile-2", "profile-3"]);
    await waitFor(() => peers[3]!.groups.getGroup(group.id) !== undefined);
    setOffline(0, true);
    const bytes = pattern(150_000);
    const record = await peers[1]!.files.sendFile(group.id, new TestFile("m.bin", bytes), blobOf(bytes));
    await waitFor(() => settled(peers[2]!, record.id) === "waiting");
    await waitFor(() => settled(peers[3]!, record.id) === "waiting");
    expect(peers[0]!.files.record(record.id)).toBeUndefined();
    await peers[2]!.files.accept(record.id);
    await peers[3]!.files.accept(record.id);
    await waitFor(() => settled(peers[1]!, record.id) === "complete", 10_000);
    expect(peers[1]!.files.record(record.id)?.groupRecipients).toMatchObject({
      "profile-0": "failed", // not connected
      "profile-2": "complete",
      "profile-3": "complete",
    });
    for (const i of [2, 3]) {
      const stored = await peers[i]!.storage.getFile(record.id);
      expect(await sha256Hex(await stored!.blob!.arrayBuffer())).toBe(await sha256Hex(bytes));
    }
  });

  it("sends to a many members, a few at a time, and none of those waiting times out", async () => {
    const { peers } = mesh(8);
    const others = Array.from({ length: 7 }, (_, i) => `profile-${i + 1}`);
    const group = await peers[0]!.groups.createGroup("Many", others);
    await waitFor(() => peers[7]!.groups.getGroup(group.id) !== undefined);
    const bytes = pattern(2 * 1024 * 1024);
    const record = await peers[0]!.files.sendFile(group.id, new TestFile("many.bin", bytes), blobOf(bytes));
    for (let i = 1; i < 8; i++) await waitFor(() => settled(peers[i]!, record.id) === "waiting");
    for (let i = 1; i < 8; i++) await peers[i]!.files.accept(record.id);
    await waitFor(() => settled(peers[0]!, record.id) === "complete", 15_000);
    for (let i = 1; i < 8; i++) {
      await waitFor(() => settled(peers[i]!, record.id) === "complete", 15_000);
      expect(peers[i]!.files.record(record.id)?.error).toBeUndefined();
    }
    expect(Object.values(peers[0]!.files.record(record.id)!.groupRecipients!).every((v) => v === "complete")).toBe(true);
  }, 25_000);

  it("fails a member whose link stays full, without blocking the others", async () => {
    const { peers, blockSlow, unblockSlow } = mesh(3, { slowPeer: 2 });
    const group = await peers[0]!.groups.createGroup("Slow", ["profile-1", "profile-2"]);
    const bytes = pattern(5 * 1024 * 1024);
    blockSlow();
    const record = await peers[1]!.files.sendFile(group.id, new TestFile("slow.bin", bytes), blobOf(bytes));
    await waitFor(() => settled(peers[0]!, record.id) === "waiting");
    await waitFor(() => settled(peers[2]!, record.id) === "waiting");
    await peers[0]!.files.accept(record.id);
    await peers[2]!.files.accept(record.id);
    await waitFor(() => settled(peers[0]!, record.id) === "complete", 15_000);
    await waitFor(() => settled(peers[2]!, record.id) === "failed", 15_000);
    expect(peers[2]!.files.record(record.id)?.error).toBe("slow recipient");
    await waitFor(() => settled(peers[1]!, record.id) === "complete", 15_000);
    unblockSlow();
  }, 20_000);

  it("sends to a member who accepts late, and lets go of one who never answers", async () => {
    const { peers } = mesh(3, { offerTtlMs: [900, 60_000, 60_000] });
    const group = await peers[0]!.groups.createGroup("Late", ["profile-1", "profile-2"]);
    const bytes = pattern(1024 * 1024);
    const record = await peers[0]!.files.sendFile(group.id, new TestFile("late.bin", bytes), blobOf(bytes));
    await waitFor(() => settled(peers[1]!, record.id) === "waiting");
    await waitFor(() => settled(peers[2]!, record.id) === "waiting");
    await peers[1]!.files.accept(record.id); // peer 2 never answers
    await waitFor(() => settled(peers[0]!, record.id) === "complete", 15_000);
    expect(peers[0]!.files.record(record.id)?.groupRecipients).toMatchObject({
      "profile-1": "complete",
      "profile-2": "declined",
    });
    expect(settled(peers[2]!, record.id)).toBe("cancelled");
    expect(peers[2]!.files.record(record.id)?.error).toBe("offer expired");
  }, 20_000);

  it("paces the author to a member whose link drains slower than it sends", async () => {
    const { peers } = mesh(3, { throttlePeer: 2, slowMs: 3_000 });
    const group = await peers[0]!.groups.createGroup("Paced", ["profile-1", "profile-2"]);
    const bytes = pattern(6 * 1024 * 1024);
    const record = await peers[1]!.files.sendFile(group.id, new TestFile("paced.bin", bytes), blobOf(bytes));
    await waitFor(() => settled(peers[0]!, record.id) === "waiting");
    await waitFor(() => settled(peers[2]!, record.id) === "waiting");
    await peers[0]!.files.accept(record.id);
    await peers[2]!.files.accept(record.id);
    await waitFor(() => settled(peers[1]!, record.id) === "complete", 15_000);
    expect(peers[1]!.files.record(record.id)?.groupRecipients).toMatchObject({ "profile-0": "complete", "profile-2": "complete" });
    const stored = await peers[2]!.storage.getFile(record.id);
    expect(await sha256Hex(await stored!.blob!.arrayBuffer())).toBe(await sha256Hex(bytes));
  }, 20_000);

  it("ignores another member's answer about someone else, and a cancel from someone who is not the author", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Forged", ["profile-1", "profile-2"]);
    const bytes = pattern(100_000);
    const record = await peers[0]!.files.sendFile(group.id, new TestFile("f.bin", bytes), blobOf(bytes));
    await waitFor(() => settled(peers[1]!, record.id) === "waiting");
    await waitFor(() => settled(peers[2]!, record.id) === "waiting");
    const base = { v: 1, room: "ABC234", conversationId: group.id, id: record.id, ts: Date.now(), authorId: "profile-0" };
    // Peer 1 says peer 2 accepted.
    peers[0]!.files.receive("p1", JSON.stringify({ ...base, kind: "group-file-accept", sender: "profile-1", via: "profile-1", recipientId: "profile-2" }));
    expect(peers[0]!.files.record(record.id)?.groupRecipients?.["profile-2"]).toBe("pending");
    // Peer 1 cancels the transfer peer 2 is offered.
    peers[2]!.files.receive("p1", JSON.stringify({ ...base, kind: "group-file-cancel", sender: "profile-1", via: "profile-1", recipientId: "profile-2", reason: "nope" }));
    expect(settled(peers[2]!, record.id)).toBe("waiting");
  });
});

describe("GroupManager against a member who misbehaves", () => {
  const frame = (group: string, over: Record<string, unknown>) =>
    JSON.stringify({ v: 1, room: "ABC234", conversationId: group, ts: Date.now(), seq: 0, relaySeq: 0, ...over });

  it("ignores a counter pushed out of range, so everyone can still write afterwards", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Counter", ["profile-1", "profile-2"]);
    await waitFor(() => peers[1]!.groups.getGroup(group.id) !== undefined);
    await waitFor(() => peers[2]!.groups.getGroup(group.id) !== undefined);
    for (const huge of [Number.MAX_SAFE_INTEGER, 2_000_000_000, 1_000_000_001]) {
      peers[1]!.groups.receive("p0", frame(group.id, { kind: "group-msg", sender: "profile-0", via: "profile-0", id: `huge-${huge}`, text: "x", relaySeq: huge, seq: huge }));
      peers[1]!.groups.receive("p0", frame(group.id, { kind: "group-ack", sender: "profile-0", via: "profile-0", id: `ack-${huge}`, ackId: "x", recipientId: "profile-0", relaySeq: huge }));
      peers[1]!.groups.receive("p0", frame(group.id, { kind: "group-system", sender: "profile-0", via: "profile-0", id: `sys-${huge}`, event: "member-left", subjectId: "profile-0", text: "x", relaySeq: huge }));
    }
    expect(peers[1]!.groups.getGroup(group.id)!.relaySeq).toBeLessThan(1_000);
    expect(peers[1]!.groups.getMessages(group.id).some((m) => m.id.startsWith("huge-"))).toBe(false);
    const sent = await peers[1]!.groups.sendText(group.id, "still works");
    await waitFor(() => peers[2]!.groups.getMessages(group.id).some((m) => m.id === sent.id));
  });

  it("does not let a change dated far ahead beat every change made after it", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Dated", ["profile-1", "profile-2"]);
    await waitFor(() => peers[1]!.groups.getGroup(group.id) !== undefined);
    peers[1]!.groups.receive("p2", JSON.stringify({
      v: 1, kind: "group-info", room: "ABC234", conversationId: group.id, sender: "profile-2", via: "profile-2",
      id: "future", ts: Date.now(), name: "Frozen", photo: "", about: "", infoAt: Date.now() + 10 * 86_400_000, infoBy: "profile-2",
    }));
    expect(peers[1]!.groups.getGroup(group.id)!.name).toBe("Dated");
    await peers[0]!.groups.updateInfo(group.id, { name: "Renamed" });
    await waitFor(() => peers[1]!.groups.getGroup(group.id)?.name === "Renamed");
  });

  it("does not fill the browser with groups from one person", async () => {
    const { peers } = mesh(2);
    const members = [
      { profileId: "profile-0", nick: "P0", avatar: "" },
      { profileId: "profile-1", nick: "P1", avatar: "" },
    ];
    for (let i = 0; i < INVITES_PER_WINDOW + 15; i++) {
      peers[0]!.groups.receive("p1", JSON.stringify({
        v: 1, kind: "group-invite", room: "ABC234", conversationId: `spam-${i}`, sender: "profile-1", via: "profile-1",
        id: `inv-${i}`, ts: Date.now(), name: `Spam ${i}`, hostId: "profile-1", createdAt: Date.now(), members,
      }));
    }
    expect(peers[0]!.groups.listGroups().length).toBe(INVITES_PER_WINDOW);
    // A group made the normal way by someone else is not held back by it.
    const mesh3 = mesh(3);
    const real = await mesh3.peers[2]!.groups.createGroup("Real", ["profile-0"]);
    await waitFor(() => mesh3.peers[0]!.groups.getGroup(real.id) !== undefined);
  });

  it("does not take a file offer for a file it already has, nor a pile of unanswered offers", async () => {
    const { peers } = mesh(2);
    const group = await peers[0]!.groups.createGroup("Files", ["profile-1"]);
    await waitFor(() => peers[1]!.groups.getGroup(group.id) !== undefined);
    const offer = (id: string) => JSON.stringify({
      v: 1, kind: "group-file-offer", room: "ABC234", conversationId: group.id, sender: "profile-0", via: "profile-0",
      id, ts: Date.now(), authorId: "profile-0", name: "a.bin", size: 4, fileType: "application/octet-stream",
      sha256: "0".repeat(64), chunkSize: 4, totalChunks: 1,
    });
    // One that is already stored as received is left alone.
    await peers[1]!.storage.putFile({
      id: "done", conversationId: group.id, direction: "in", authorId: "profile-0", name: "kept.bin", size: 4, type: "x",
      sha256: "0".repeat(64), chunkSize: 4, totalChunks: 1, state: "complete", progress: 4, createdAt: 1, updatedAt: 1,
    });
    peers[1]!.files.receive("p0", offer("done"));
    await new Promise((r) => setTimeout(r, 50));
    for (let i = 0; i < OFFERS_WAITING_MAX + 10; i++) peers[1]!.files.receive("p0", offer(`o${i}`));
    await new Promise((r) => setTimeout(r, 100));
    expect((await peers[1]!.storage.getFile("done"))?.name).toBe("kept.bin");
    expect((await peers[1]!.storage.getFile("done"))?.state).toBe("complete");
    let stored = 0;
    for (let i = 0; i < OFFERS_WAITING_MAX + 10; i++) if (await peers[1]!.storage.getFile(`o${i}`)) stored++;
    expect(stored).toBe(OFFERS_WAITING_MAX);
  });
});


describe("app messages in a group", () => {
  it("reach a member who was away, without unread, preview or sound", async () => {
    const { peers, setOffline } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Play", ["profile-1", "profile-2"]);
    await waitFor(() => peers[2]!.groups.getGroup(group.id) !== undefined);
    const before = { ...peers[2]!.groups.getGroup(group.id)! };
    setOffline(2, true);
    const sent = await peers[0]!.groups.sendText(group.id, "Vote", { app: { t: "vote", p: "p1", c: 1 } });
    setOffline(2, false);
    peers[0]!.groups.handlePeerOpen("profile-2");
    await waitFor(() => peers[2]!.groups.getMessages(group.id).some((m) => m.id === sent.id));
    expect(peers[2]!.groups.getMessages(group.id).find((m) => m.id === sent.id)?.app).toEqual({ t: "vote", p: "p1", c: 1 });
    expect(peers[2]!.groups.getGroup(group.id)?.unread).toBe(before.unread);
    expect(peers[2]!.groups.getGroup(group.id)?.lastPreview).toBe(before.lastPreview);
  });
});
