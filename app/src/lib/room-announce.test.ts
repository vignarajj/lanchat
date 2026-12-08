import { describe, expect, it } from "vitest";
import { RoomAnnouncements } from "./room-announce.ts";
import { ANNOUNCEMENT_MAX, decodeFrame, encodeFrame, type RoomAnnounceFrame } from "./wire.ts";

// Room announcement: owner-only, re-sent to latecomers, accepted only from the
// current owner's profile, dropped when ownership moves on.

const ROOM = "ABC123";

interface Net {
  sent: { to: string; data: string }[];
  open: Set<string>;
  profiles: Record<string, string>;
  owner: string | undefined;
}

function node(profileId: string, net: Net, peers: string[]) {
  let changes = 0;
  const ann = new RoomAnnouncements({
    room: ROOM,
    profileId,
    transport: {
      isOpen: (peerId) => net.open.has(peerId),
      send: (to, data) => {
        net.sent.push({ to, data });
        return true;
      },
      peers: () => peers,
      peerProfileId: (peerId) => net.profiles[peerId],
    },
    ownerProfileId: () => net.owner,
    now: () => 1_000,
    onChange: () => changes++,
  });
  return { ann, changes: () => changes };
}

function frame(overrides: Partial<RoomAnnounceFrame> = {}): string {
  return encodeFrame({
    v: 1,
    kind: "room-announce",
    room: ROOM,
    sender: "prof-owner",
    id: "ann-1",
    ts: 1,
    conversationId: "",
    text: "Lunch at noon",
    postedAt: 10,
    ...overrides,
  });
}

describe("RoomAnnouncements", () => {
  it("lets the owner post to every open peer and re-send to latecomers", () => {
    const net: Net = { sent: [], open: new Set(["p2"]), profiles: {}, owner: "prof-owner" };
    const { ann } = node("prof-owner", net, ["p2", "p3"]);
    expect(ann.post("  Lunch at noon  ")).toBe(true);
    expect(ann.current).toMatchObject({ text: "Lunch at noon", author: "prof-owner" });
    expect(net.sent.map((s) => s.to)).toEqual(["p2"]); // p3's channel is not open yet
    const decoded = decodeFrame(net.sent[0]!.data);
    expect(decoded).toMatchObject({ kind: "room-announce", text: "Lunch at noon", room: ROOM });
    net.open.add("p3");
    ann.handlePeerReady("p3");
    expect(net.sent.map((s) => s.to)).toEqual(["p2", "p3"]);
    expect(ann.clear()).toBe(true);
    expect(decodeFrame(net.sent.at(-1)!.data)).toMatchObject({ text: "" });
  });

  it("refuses to post or clear for a non-owner, and rejects empty or long text", () => {
    const net: Net = { sent: [], open: new Set(["p1"]), profiles: {}, owner: "prof-owner" };
    const { ann } = node("prof-guest", net, ["p1"]);
    expect(ann.post("hi")).toBe(false);
    expect(ann.clear()).toBe(false);
    net.owner = "prof-guest";
    expect(ann.post("   ")).toBe(false);
    expect(ann.post("x".repeat(ANNOUNCEMENT_MAX + 1))).toBe(false);
    expect(ann.post("x".repeat(ANNOUNCEMENT_MAX))).toBe(true);
    expect(net.sent).toHaveLength(1);
  });

  it("accepts a notice only from the current owner's own channel", () => {
    const net: Net = { sent: [], open: new Set(), profiles: { p1: "prof-owner", p2: "prof-other" }, owner: "prof-owner" };
    const { ann, changes } = node("prof-me", net, []);
    ann.receive("p2", frame({ sender: "prof-other" })); // not the owner
    ann.receive("p2", frame()); // claims the owner but arrives on another peer's channel
    ann.receive("p1", frame({ room: "ZZZ999" })); // another room
    expect(ann.current).toBeNull();
    ann.receive("p1", frame());
    expect(ann.current).toEqual({ text: "Lunch at noon", postedAt: 10, author: "prof-owner" });
    ann.receive("p1", frame({ text: "older", postedAt: 5 })); // out of order
    expect(ann.current?.text).toBe("Lunch at noon");
    ann.receive("p1", frame({ text: "" }));
    expect(ann.current).toBeNull();
    expect(changes()).toBe(2);
  });

  it("drops the notice when ownership passes to someone else", () => {
    const net: Net = { sent: [], open: new Set(), profiles: { p1: "prof-owner" }, owner: "prof-owner" };
    const { ann } = node("prof-me", net, []);
    ann.receive("p1", frame());
    net.owner = undefined; // owner away, grace period: keep it
    ann.handleOwnerChange();
    expect(ann.current).not.toBeNull();
    net.owner = "prof-owner"; // came back
    ann.handleOwnerChange();
    expect(ann.current).not.toBeNull();
    net.owner = "prof-heir";
    ann.handleOwnerChange();
    expect(ann.current).toBeNull();
  });

  it("validates the frame on the wire", () => {
    expect(decodeFrame(frame({ text: "x".repeat(ANNOUNCEMENT_MAX + 1) }))).toBeNull();
    expect(decodeFrame(frame({ conversationId: "dm:a:b" as "" }))).toBeNull();
    expect(decodeFrame(JSON.stringify({ ...JSON.parse(frame()), postedAt: "soon" }))).toBeNull();
    expect(decodeFrame(frame({ text: "  hi  " }))).toMatchObject({ text: "hi" });
  });
});
