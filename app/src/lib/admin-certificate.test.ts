import { describe, expect, it } from "vitest";
import { certificateNotice } from "./admin-certificate.ts";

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
