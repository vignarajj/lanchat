import { describe, expect, it } from "vitest";
import { buildReport, linkPath, note, readEvents, reportName, serverFacts } from "./diagnostics.ts";

const memory = () => {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value) };
};

describe("diagnostics events", () => {
  it("counts codes and keeps the latest 200", () => {
    const store = memory();
    for (let i = 0; i < 250; i++) note("link:open", store, 1000 + i);
    note("server:lost", store, 2000);
    const log = readEvents(store);
    expect(log.counts).toEqual({ "link:open": 250, "server:lost": 1 });
    expect(log.recent).toHaveLength(200);
    expect(log.recent.at(-1)).toEqual({ at: 2000, code: "server:lost" });
    expect(log.since).toBe(1000);
  });

  it("takes the shapes it knows and refuses anything that could carry words", () => {
    const store = memory();
    for (const good of ["app:opened", "error:room-locked", "storage:saveOutgoing", "uncaught:TypeError index-Ab1.js:12"]) note(good, store);
    for (const bad of ["Ana said hello", "error:Ana could not be reached", "link:open ana", "uncaught:TypeError Ana is undefined", "note:x", "error:"]) note(bad, store);
    expect(Object.keys(readEvents(store).counts)).toEqual(["app:opened", "error:room-locked", "storage:saveOutgoing", "uncaught:TypeError index-Ab1.js:12"]);
  });

  it("starts again from a damaged list, and drops codes that were edited into it", () => {
    const store = memory();
    store.setItem("lanchat.events.v1", "{nonsense");
    expect(readEvents(store).recent).toEqual([]);
    store.setItem("lanchat.events.v1", JSON.stringify({ since: 1, counts: { "Ana": 1, "net:offline": 2 }, recent: [{ at: 1, code: "Ana" }] }));
    expect(readEvents(store)).toEqual({ since: 1, counts: { "net:offline": 2 }, recent: [] });
  });

  it("does nothing without storage", () => {
    expect(() => note("app:opened", null)).not.toThrow();
  });
});

describe("diagnostics report", () => {
  it("describes the path of a link without its addresses", () => {
    const path = linkPath([
      { id: "T", type: "transport", selectedCandidatePairId: "P" },
      { id: "P", type: "candidate-pair", localCandidateId: "L", remoteCandidateId: "R", currentRoundTripTime: 0.0123 },
      { id: "L", type: "local-candidate", candidateType: "host", protocol: "udp", address: "192.168.1.20" },
      { id: "R", type: "remote-candidate", candidateType: "prflx", protocol: "udp", address: "192.168.1.30" },
    ]);
    expect(path).toEqual({ localType: "host", remoteType: "prflx", protocol: "udp", roundTripMs: 12 });
    expect(linkPath([])).toEqual({});
  });

  it("finds the used pair where the browser names no selected one (Safari, Firefox)", () => {
    const path = linkPath([
      { id: "P", type: "candidate-pair", state: "succeeded", nominated: true, localCandidateId: "L", remoteCandidateId: "R" },
      { id: "L", type: "local-candidate", candidateType: "host", protocol: "tcp" },
    ]);
    expect(path).toEqual({ localType: "host", protocol: "tcp" });
  });

  it("keeps only safe facts from the server", () => {
    const facts = serverFacts({ version: "1.2.3", protocol: 3, uptimeSeconds: 5, certificate: { daysLeft: 300 }, aiOrigins: ["http://mac.local:11434"], rooms: 4, linkPreviews: true });
    expect(facts).toEqual({ version: "1.2.3", protocol: 3, uptimeSeconds: 5, certificateDaysLeft: 300, linkPreviews: true, nearbyRooms: false });
    expect(serverFacts(undefined)).toBe("unreachable");
  });

  it("writes one readable file, named by the time", () => {
    const at = Date.UTC(2026, 11, 16, 9, 5);
    const report = JSON.parse(
      buildReport({
        app: { version: "0.10.1", protocol: 3 },
        server: "unreachable",
        browser: { userAgent: "x" },
        storage: { persisted: true },
        now: { server: "online", people: 1, links: [{ state: "open" }], groupSizes: [3], directChats: 1, messages: { waiting: 0, notDelivered: 0 }, files: {} },
        events: { since: at, counts: { "link:open": 1 }, recent: [{ at, code: "link:open" }] },
        made: at,
      }),
    );
    expect(report.report).toBe("lanchat-diagnostics");
    expect(report.recent).toEqual([{ at: "2026-12-16T09:05:00.000Z", code: "link:open" }]);
    expect(reportName(at)).toBe("lanchat-diagnostics-20261216-0905.json");
  });
});
