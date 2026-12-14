import { describe, expect, it } from "vitest";
import {
  cleanText,
  parseJoinRequest,
  parseRequestApproved,
  parseRequestDenied,
  parseRequestSent,
  parseResolved,
  parseRooms,
} from "./rooms-wire.ts";

const listing = { id: "abc123", name: "Lounge", count: 2, capacity: 5, state: "open" };

describe("cleanText", () => {
  it("strips control and direction-override characters, trims and cuts", () => {
    expect(cleanText("  Ro‮om\n  ", 40)).toBe("Room");
    expect(cleanText("x".repeat(50), 40)).toBe("x".repeat(40));
    expect(cleanText("🙂".repeat(50), 3)).toBe("🙂🙂🙂");
  });
  it("returns null for anything that leaves nothing to show", () => {
    expect(cleanText("   ", 10)).toBeNull();
    expect(cleanText("‮\n", 10)).toBeNull();
    expect(cleanText(5, 10)).toBeNull();
    expect(cleanText(undefined, 10)).toBeNull();
  });
});

describe("parseRooms", () => {
  it("accepts a well-formed list", () => {
    expect(parseRooms({ type: "rooms", rooms: [listing, { ...listing, id: "b", state: "closed", count: 5 }] })).toEqual([
      listing,
      { ...listing, id: "b", state: "closed", count: 5 },
    ]);
    expect(parseRooms({ rooms: [] })).toEqual([]);
  });

  it("rejects a frame with no list", () => {
    expect(parseRooms(null)).toBeNull();
    expect(parseRooms("x")).toBeNull();
    expect(parseRooms({})).toBeNull();
    expect(parseRooms({ rooms: "nope" })).toBeNull();
  });

  it("skips bad entries and keeps the good ones", () => {
    const rooms = parseRooms({
      rooms: [
        listing,
        null,
        "x",
        { ...listing, id: "" },
        { ...listing, id: "x".repeat(65) },
        { ...listing, name: "   " },
        { ...listing, count: -1 },
        { ...listing, count: 101 },
        { ...listing, count: 1.5 },
        { ...listing, capacity: 0 },
        { ...listing, state: "weird" },
        { ...listing, count: "2" },
      ],
    });
    expect(rooms).toEqual([listing]);
  });

  it("cleans names and caps the list", () => {
    expect(parseRooms({ rooms: [{ ...listing, name: "Lo‮unge\n" }] })![0]!.name).toBe("Lounge");
    const many = Array.from({ length: 80 }, (_, i) => ({ ...listing, id: `id${i}` }));
    expect(parseRooms({ rooms: many })).toHaveLength(50);
  });
});

describe("request frames", () => {
  it("parses join-request", () => {
    expect(parseJoinRequest({ type: "join-request", id: "r1", nick: " zed " })).toEqual({ id: "r1", nick: "zed" });
    expect(parseJoinRequest({ id: "r1", nick: "" })).toBeNull();
    expect(parseJoinRequest({ id: "", nick: "zed" })).toBeNull();
    expect(parseJoinRequest({ id: "r1" })).toBeNull();
    expect(parseJoinRequest(null)).toBeNull();
    expect(parseJoinRequest({ id: "r1", nick: "a‮b" })?.nick).toBe("ab");
  });

  it("parses join-request-resolved with and without a decider", () => {
    expect(parseResolved({ id: "r1", outcome: "approved", by: "bob" })).toEqual({ id: "r1", outcome: "approved", by: "bob" });
    expect(parseResolved({ id: "r1", outcome: "cancelled" })).toEqual({ id: "r1", outcome: "cancelled" });
    expect(parseResolved({ id: "r1", outcome: "maybe" })).toBeNull();
    expect(parseResolved({ id: "r1", outcome: "denied", by: "" })).toBeNull();
    expect(parseResolved({ outcome: "denied" })).toBeNull();
  });

  it("parses request-sent", () => {
    expect(parseRequestSent({ id: "r1", ttlMs: 120000 })).toEqual({ id: "r1", ttlMs: 120000 });
    expect(parseRequestSent({ id: "r1", ttlMs: 0 })).toBeNull();
    expect(parseRequestSent({ id: "r1", ttlMs: -5 })).toBeNull();
    expect(parseRequestSent({ id: "r1", ttlMs: 1e12 })).toBeNull();
    expect(parseRequestSent({ id: "r1", ttlMs: "120000" })).toBeNull();
    expect(parseRequestSent({ ttlMs: 1000 })).toBeNull();
  });

  it("parses request-approved and insists on a real room code", () => {
    expect(parseRequestApproved({ id: "r1", room: "ABC234", token: "abcd" })).toEqual({ id: "r1", room: "ABC234", token: "abcd" });
    expect(parseRequestApproved({ id: "r1", room: "abc234", token: "abcd" })).toBeNull();
    expect(parseRequestApproved({ id: "r1", room: "ABC23", token: "abcd" })).toBeNull();
    expect(parseRequestApproved({ id: "r1", room: "ABC234" })).toBeNull();
    expect(parseRequestApproved({ id: "r1", room: "ABC234", token: "x".repeat(65) })).toBeNull();
  });

  it("parses request-denied", () => {
    for (const reason of ["denied", "expired", "closed"]) {
      expect(parseRequestDenied({ id: "r1", reason })).toEqual({ id: "r1", reason });
    }
    expect(parseRequestDenied({ id: "r1", reason: "approved" })).toBeNull();
    expect(parseRequestDenied({ id: "r1", reason: "cancelled" })).toBeNull();
    expect(parseRequestDenied({ id: "r1" })).toBeNull();
  });
});
