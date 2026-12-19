import { describe, expect, it } from "vitest";
import { certificateNotice, joinAddressNotes, joinAddressRows } from "./admin-certificate.ts";

const report = (over: Partial<Parameters<typeof certificateNotice>[0] & object> = {}) => ({
  expires: "2027-01-01T00:00:00.000Z",
  daysLeft: 200,
  missingAddresses: [] as string[],
  coversAddresses: true,
  ...over,
});

describe("certificateNotice", () => {
  it("says nothing while the certificate is healthy or unknown", () => {
    expect(certificateNotice(report())).toEqual([]);
    expect(certificateNotice(undefined)).toEqual([]);
    expect(certificateNotice(null)).toEqual([]);
  });

  it("warns in the last two weeks, in the singular on the last day", () => {
    expect(certificateNotice(report({ daysLeft: 14 }))[0]).toBe("The server's certificate ends in 14 days.");
    expect(certificateNotice(report({ daysLeft: 1 }))[0]).toBe("The server's certificate ends in 1 day.");
    expect(certificateNotice(report({ daysLeft: 15 }))).toEqual([]);
  });

  it("says it has ended, and what to run", () => {
    const lines = certificateNotice(report({ daysLeft: -3 }));
    expect(lines[0]).toContain("has ended");
    expect(lines.at(-1)).toContain("pnpm gen:certs --if-needed");
  });

  it("names an address the certificate misses", () => {
    const lines = certificateNotice(report({ coversAddresses: false, missingAddresses: ["10.0.0.9"] }));
    expect(lines[0]).toContain("10.0.0.9");
    expect(lines).toHaveLength(2);
  });
});

describe("join addresses", () => {
  const ok = { address: "192.168.1.8", url: "https://192.168.1.8:8443", covered: true };
  const bad = { address: "10.0.0.5", url: "https://10.0.0.5:8443", covered: false };

  it("lists the addresses the certificate names first", () => {
    expect(joinAddressRows([bad, ok]).map((row) => row.address)).toEqual(["192.168.1.8", "10.0.0.5"]);
    expect(joinAddressRows([bad, ok])[0]!.status).toBe("Certificate OK");
    expect(joinAddressRows([bad, ok])[1]!.status).toContain("warning");
  });

  it("copes with a server that sends nothing", () => {
    expect(joinAddressRows(undefined)).toEqual([]);
    expect(joinAddressRows(null)).toEqual([]);
  });

  it("says nothing when there is an address, covered or not (the top of the screen explains the second)", () => {
    expect(joinAddressNotes([ok])).toEqual([]);
    expect(joinAddressNotes([ok, bad])).toEqual([]);
  });

  it("says plainly when the computer has no network address", () => {
    expect(joinAddressNotes([])[0]).toContain("no network address");
    expect(joinAddressNotes(undefined)[0]).toContain("no network address");
  });
});
