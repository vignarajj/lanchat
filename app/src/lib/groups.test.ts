import { describe, expect, it } from "vitest";
import { GroupManager } from "./groups.ts";
import { GroupFileManager } from "./group-files.ts";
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
  it("holds a group file to the admin's limit at the author, the host and a recipient", async () => {
    const MIB = 1024 * 1024;
    const bytes = pattern(1000);
    // Which side has the lower limit: the author refuses to send; a host passes
    // nothing on; a recipient declines.
    const author = mesh(3);
    const a = await author.peers[0]!.groups.createGroup("Limit", ["profile-1", "profile-2"]);
    await waitFor(() => author.peers[1]!.groups.getGroup(a.id) !== undefined);
    author.peers[1]!.files.setMaxBytes(500);
    await expect(author.peers[1]!.files.sendFile(a.id, new TestFile("f.bin", bytes), blobOf(bytes))).rejects.toThrow("limit");

    const host = mesh(3);
    const h = await host.peers[0]!.groups.createGroup("Limit", ["profile-1", "profile-2"]);
    await waitFor(() => host.peers[1]!.groups.getGroup(h.id) !== undefined);
    host.peers[0]!.files.setMaxBytes(500);
    const refused = await host.peers[1]!.files.sendFile(h.id, new TestFile("f.bin", bytes), blobOf(bytes));
    await waitFor(() => host.peers[1]!.files.record(refused.id)?.groupRecipients?.["profile-2"] === "declined");
    expect(host.peers[1]!.files.record(refused.id)?.groupRecipients?.["profile-0"]).toBe("declined");
    expect(host.peers[1]!.files.activeOutgoingId).toBeNull();
    expect(host.peers[2]!.files.record(refused.id)).toBeUndefined();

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

  it("delivers a host-authored file only to accepting recipients", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Files", ["profile-1", "profile-2"]);
    const bytes = pattern(200_000);
    const record = await peers[0]!.files.sendFile(group.id, new TestFile("host.bin", bytes), blobOf(bytes));
    await waitFor(() => peers[1]!.files.record(record.id)?.state === "waiting");
    await waitFor(() => peers[2]!.files.record(record.id)?.state === "waiting");
    await peers[1]!.files.accept(record.id);
    await peers[2]!.files.decline(record.id);
    await waitFor(() => peers[0]!.files.record(record.id)?.state === "complete");
    await waitFor(() => peers[1]!.files.record(record.id)?.state === "complete");
    expect(peers[2]!.files.record(record.id)?.state).toBe("declined");
    const stored = await peers[1]!.storage.getFile(record.id);
    expect(stored?.blob).toBeDefined();
    expect(await sha256Hex(await stored!.blob!.arrayBuffer())).toBe(await sha256Hex(bytes));
    expect(await peers[2]!.storage.getFile(record.id)).toBeDefined();
    expect((await peers[2]!.storage.getFile(record.id))?.blob).toBeUndefined();
    expect(peers[0]!.files.record(record.id)?.groupRecipients).toMatchObject({
      "profile-1": "complete",
      "profile-2": "declined",
    });
  });

  it("relays a member-authored file through the host to accepting recipients", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Relay", ["profile-1", "profile-2"]);
    const bytes = pattern(150_000);
    const record = await peers[1]!.files.sendFile(group.id, new TestFile("member.bin", bytes), blobOf(bytes));
    await waitFor(() => peers[0]!.files.record(record.id)?.state === "waiting");
    await waitFor(() => peers[2]!.files.record(record.id)?.state === "waiting");
    await peers[0]!.files.accept(record.id);
    await peers[2]!.files.accept(record.id);
    await waitFor(() => peers[1]!.files.record(record.id)?.state === "complete", 10_000);
    await waitFor(() => peers[0]!.files.record(record.id)?.state === "complete");
    await waitFor(() => peers[2]!.files.record(record.id)?.state === "complete");
    expect(peers[1]!.files.record(record.id)?.groupRecipients).toMatchObject({
      "profile-0": "complete",
      "profile-2": "complete",
    });
    // The host's own view counts itself too, not only the members it relays to.
    await waitFor(() => peers[0]!.files.record(record.id)?.groupRecipients?.["profile-2"] === "complete");
    expect(peers[0]!.files.record(record.id)?.groupRecipients).toEqual({
      "profile-0": "complete",
      "profile-2": "complete",
    });
    expect((await peers[0]!.storage.getFile(record.id))?.groupRecipients?.["profile-0"]).toBe("complete");
    const stored = await peers[2]!.storage.getFile(record.id);
    expect(await sha256Hex(await stored!.blob!.arrayBuffer())).toBe(await sha256Hex(bytes));
  });

  it("fails a slow recipient independently without blocking the other", async () => {
    const { peers, blockSlow, unblockSlow } = mesh(3, { slowPeer: 2 });
    const group = await peers[0]!.groups.createGroup("Slow", ["profile-1", "profile-2"]);
    const bytes = pattern(5 * 1024 * 1024);
    blockSlow();
    const record = await peers[1]!.files.sendFile(group.id, new TestFile("slow.bin", bytes), blobOf(bytes));
    await waitFor(() => peers[0]!.files.record(record.id)?.state === "waiting");
    await waitFor(() => peers[2]!.files.record(record.id)?.state === "waiting");
    await peers[0]!.files.accept(record.id);
    await peers[2]!.files.accept(record.id);
    await waitFor(() => peers[0]!.files.record(record.id)?.state === "complete", 15_000);
    await waitFor(() => peers[2]!.files.record(record.id)?.state === "failed", 15_000);
    expect(peers[2]!.files.record(record.id)?.error).toBe("slow recipient");
    unblockSlow();
  }, 20_000);

  it("delivers a member-authored file to a recipient who accepts late", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Late", ["profile-1", "profile-2"]);
    // Larger than the host's 4 MiB per-recipient queue: a stream that starts
    // before profile-2 answers would overflow its pending queue.
    const bytes = pattern(6 * 1024 * 1024);
    const record = await peers[1]!.files.sendFile(group.id, new TestFile("late.bin", bytes), blobOf(bytes));
    await waitFor(() => peers[0]!.files.record(record.id)?.state === "waiting");
    await waitFor(() => peers[2]!.files.record(record.id)?.state === "waiting");
    await peers[0]!.files.accept(record.id);
    // Long enough for the whole file to stream at the paced rate (~0.25 s).
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(peers[2]!.files.record(record.id)?.state).toBe("waiting");
    await peers[2]!.files.accept(record.id);
    await waitFor(() => peers[2]!.files.record(record.id)?.state !== "receiving", 15_000);
    expect(peers[2]!.files.record(record.id)?.error).toBeUndefined();
    expect(peers[2]!.files.record(record.id)?.state).toBe("complete");
    await waitFor(() => peers[0]!.files.record(record.id)?.state === "complete", 15_000);
    await waitFor(() => peers[1]!.files.record(record.id)?.state === "complete", 15_000);
    expect(peers[1]!.files.record(record.id)?.groupRecipients).toMatchObject({
      "profile-0": "complete",
      "profile-2": "complete",
    });
    const stored = await peers[2]!.storage.getFile(record.id);
    expect(await sha256Hex(await stored!.blob!.arrayBuffer())).toBe(await sha256Hex(bytes));
  }, 20_000);

  it("streams to the members who accepted once the offer window closes", async () => {
    // The author's window closes first; profile-2's own prompt is still open,
    // so the host expires it when its pending queue passes the 4 MiB cap.
    const { peers } = mesh(3, { offerTtlMs: [60_000, 300, 60_000] });
    const group = await peers[0]!.groups.createGroup("Expiry", ["profile-1", "profile-2"]);
    const bytes = pattern(6 * 1024 * 1024);
    const record = await peers[1]!.files.sendFile(group.id, new TestFile("expiry.bin", bytes), blobOf(bytes));
    await waitFor(() => peers[0]!.files.record(record.id)?.state === "waiting");
    await waitFor(() => peers[2]!.files.record(record.id)?.state === "waiting");
    await peers[0]!.files.accept(record.id);
    expect(peers[1]!.files.record(record.id)?.state).toBe("offering");
    await waitFor(() => peers[1]!.files.record(record.id)?.state === "complete", 15_000);
    await waitFor(() => peers[0]!.files.record(record.id)?.state === "complete", 15_000);
    expect(peers[1]!.files.record(record.id)?.groupRecipients).toMatchObject({
      "profile-0": "complete",
      "profile-2": "declined",
    });
    expect(peers[2]!.files.record(record.id)?.state).toBe("cancelled");
    expect(peers[2]!.files.record(record.id)?.error).toBe("offer expired");
  }, 20_000);

  it("paces the author to a recipient that drains slower than it sends", async () => {
    // profile-2's link drains at a few MiB/s, well under the author's paced
    // rate: without backpressure its relay queue passes the 4 MiB cap.
    const { peers } = mesh(3, { throttlePeer: 2, slowMs: 3_000 });
    const group = await peers[0]!.groups.createGroup("Paced", ["profile-1", "profile-2"]);
    const bytes = pattern(6 * 1024 * 1024);
    const record = await peers[1]!.files.sendFile(group.id, new TestFile("paced.bin", bytes), blobOf(bytes));
    await waitFor(() => peers[0]!.files.record(record.id)?.state === "waiting");
    await waitFor(() => peers[2]!.files.record(record.id)?.state === "waiting");
    await peers[0]!.files.accept(record.id);
    await peers[2]!.files.accept(record.id);
    await waitFor(() => peers[1]!.files.record(record.id)?.state === "complete", 15_000);
    expect(peers[1]!.files.record(record.id)?.groupRecipients).toMatchObject({
      "profile-0": "complete",
      "profile-2": "complete",
    });
    const stored = await peers[2]!.storage.getFile(record.id);
    expect(await sha256Hex(await stored!.blob!.arrayBuffer())).toBe(await sha256Hex(bytes));
  }, 20_000);
});
