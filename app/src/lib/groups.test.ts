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
  // throttlePeer: a link that drains, but slower than the author sends.
  let throttleTick = 0;

  const peerIdFor = (index: number) => `p${index}`;
  const indexForProfile = (profileId: string) => profiles.findIndex((p) => p.id === profileId);

  for (let i = 0; i < count; i++) {
    const storage = new MemoryChatStorage();
    const transport = {
      isOpen: () => true,
      send: (peerId: string, data: string | ArrayBuffer) => {
        const target = Number(peerId.slice(1));
        const targetPeer = peers[target];
        if (!targetPeer) return false;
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
      ackTimeoutMs: 200,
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
    blockSlow: () => { blocked = true; },
    unblockSlow: () => { blocked = false; },
  };
}

describe("GroupManager", () => {
  it("creates a 3-peer group with immutable membership and host badge", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Weekend", ["profile-1", "profile-2"]);
    expect(group.members.map((m) => m.profileId)).toEqual(["profile-0", "profile-1", "profile-2"]);
    expect(group.hostId).toBe("profile-0");
    await waitFor(() => peers[1]!.groups.getGroup(group.id) !== undefined);
    await waitFor(() => peers[2]!.groups.getGroup(group.id) !== undefined);
    expect(peers[1]!.groups.getGroup(group.id)?.hostId).toBe("profile-0");
    expect(peers[2]!.groups.getMessages(group.id).length).toBe(1); // created system event
  });

  it("rejects groups smaller than 3 or larger than 5", async () => {
    const { peers } = mesh(6);
    await expect(peers[0]!.groups.createGroup("too small", ["profile-1"])).rejects.toThrow("2–4");
    await expect(
      peers[0]!.groups.createGroup("too big", ["profile-1", "profile-2", "profile-3", "profile-4", "profile-5"]),
    ).rejects.toThrow("2–4");
  });

  it("relays 100 messages from every peer with host sequencing and no duplicates", async () => {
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
      const relaySeqs = messages.map((m) => m.relaySeq).filter((n): n is number => n !== undefined);
      expect(new Set(relaySeqs).size).toBe(300);
      expect(Math.min(...relaySeqs)).toBe(1);
      expect(Math.max(...relaySeqs)).toBe(300);
    }
  }, 20_000);

  it("relays stickers from a member through the host to everyone", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Stickers", ["profile-1", "profile-2"]);
    await waitFor(() => peers[1]!.groups.getGroup(group.id) !== undefined);
    const custom = { pack: "custom", id: "mine-1", data: "data:image/png;base64,iVBORw0KGgo=" };
    const fromMember = await peers[1]!.groups.sendSticker(group.id, custom);
    const fromHost = await peers[0]!.groups.sendSticker(group.id, { pack: "faces", id: "happy" });
    await waitFor(() =>
      peers.every((peer) => peer.groups.getMessages(group.id).filter((m) => m.sticker).length === 2),
    );
    for (const peer of peers) {
      const byId = new Map(peer.groups.getMessages(group.id).map((m) => [m.id, m]));
      expect(byId.get(fromMember.id)?.sticker).toEqual(custom);
      expect(byId.get(fromHost.id)?.sticker).toEqual({ pack: "faces", id: "happy" });
      expect(byId.get(fromMember.id)?.text).toBe("");
    }
    expect(peers[2]!.groups.getGroup(group.id)?.lastPreview).toBe("Sticker");
    await expect(peers[1]!.groups.sendSticker(group.id, { pack: "custom", id: "x" })).rejects.toThrow("invalid sticker");
  });

  it("relays link cards from a member through the host to everyone", async () => {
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

  it("tracks per-recipient delivery, never host-only delivery", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Receipts", ["profile-1", "profile-2"]);
    const message = await peers[1]!.groups.sendText(group.id, "hello group");
    await waitFor(() => peers[1]!.groups.getMessages(group.id).find((m) => m.id === message.id)?.state === "delivered");
    const stored = peers[1]!.groups.getMessages(group.id).find((m) => m.id === message.id)!;
    expect(stored.receipts).toEqual({ "profile-0": "delivered", "profile-2": "delivered" });
    const hostCopy = peers[0]!.groups.getMessages(group.id).find((m) => m.id === message.id)!;
    expect(hostCopy.receipts?.["profile-2"]).toBe("delivered");
  });

  it("marks the group unavailable on host loss and active again on host return", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Host loss", ["profile-1", "profile-2"]);
    peers[1]!.groups.handlePeerClose("profile-0");
    expect(peers[1]!.groups.getGroup(group.id)?.state).toBe("unavailable");
    peers[1]!.groups.handlePeerOpen("profile-0");
    expect(peers[1]!.groups.getGroup(group.id)?.state).toBe("active");
  });

  it("ends the group for members when the host leaves intentionally", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Ending", ["profile-1", "profile-2"]);
    await peers[0]!.groups.endHostedGroups("test");
    await waitFor(() => peers[1]!.groups.getGroup(group.id)?.state === "ended");
    expect(peers[2]!.groups.getGroup(group.id)?.state).toBe("ended");
    expect(peers[1]!.groups.getMessages(group.id).some((m) => m.system && /ended/.test(m.text))).toBe(true);
  });

  it("keeps a hosted group across a refresh of the same room, and ends it on any other load", async () => {
    const { peers } = mesh(3);
    const host = peers[0]!;
    const group = await host.groups.createGroup("Refresh", ["profile-1", "profile-2"]);
    await host.groups.sendText(group.id, "before");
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
    const load = async (room: string, resumeHosted: boolean) => {
      const manager = new GroupManager({ storage: host.storage, profile: host.profile, room, transport, resumeHosted });
      await manager.init();
      return manager;
    };

    const refreshed = await load(group.room, true);
    expect(refreshed.getGroup(group.id)?.state).toBe("active");
    expect(refreshed.getMessages(group.id).some((m) => m.text === "before")).toBe(true);

    expect((await load(group.room, false)).getGroup(group.id)?.state).toBe("ended");
    // Once over, a later refresh does not bring it back.
    expect((await load(group.room, true)).getGroup(group.id)?.state).toBe("ended");
  });

  it("relays typing without persisting it", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Typing", ["profile-1", "profile-2"]);
    peers[1]!.groups.notifyTyping(group.id);
    await waitFor(() => peers[2]!.groups.typingNames(group.id).includes("P1"));
    await waitFor(() => !peers[2]!.groups.typingNames(group.id).includes("P1"));
    expect(peers[2]!.storage.messages.size).toBe(1); // only the created event
  });

  it("exports group records/messages and clears them with the group", async () => {
    const { peers } = mesh(3);
    const group = await peers[0]!.groups.createGroup("Export", ["profile-1", "profile-2"]);
    await peers[1]!.groups.sendText(group.id, "export me");
    await waitFor(() => peers[1]!.groups.getMessages(group.id).some((m) => m.text === "export me"));
    const exported = await peers[1]!.storage.exportData();
    expect(exported.groups.map((g) => g.id)).toContain(group.id);
    expect(exported.messages.some((m) => m.text === "export me")).toBe(true);
    await peers[1]!.groups.clearGroup(group.id);
    expect(peers[1]!.groups.getGroup(group.id)).toBeUndefined();
    expect(await peers[1]!.storage.listMessages(group.id)).toEqual([]);
    expect(await peers[1]!.storage.getGroup(group.id)).toBeUndefined();
  });

  it("drops outsider and forged-membership payloads", async () => {
    const { peers } = mesh(4);
    const group = await peers[0]!.groups.createGroup("Closed", ["profile-1", "profile-2"]);
    const outsider = peers[3]!;
    // Outsider fabricates a group message with itself as author.
    const frame = JSON.stringify({
      v: 1,
      kind: "group-msg",
      room: "ABC234",
      conversationId: group.id,
      sender: "profile-3",
      via: "profile-3",
      id: "fake",
      ts: Date.now(),
      seq: 0,
      relaySeq: 0,
      text: "intrude",
    });
    peers[1]!.groups.receive("p3", frame);
    expect(peers[1]!.groups.getMessages(group.id).some((m) => m.id === "fake")).toBe(false);
    void outsider;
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
