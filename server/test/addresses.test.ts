// Which of this computer's addresses count as a way in for other devices.
import { describe, expect, it } from "vitest";
import { isLinkLocal } from "../src/index.ts";

describe("isLinkLocal", () => {
  it("is true for the self-assigned 169.254 addresses no other device can use", () => {
    expect(isLinkLocal("169.254.1.220")).toBe(true);
    expect(isLinkLocal("169.254.0.1")).toBe(true);
  });
  it("is false for real LAN addresses", () => {
    for (const address of ["172.16.16.190", "192.168.1.20", "10.0.0.5", "100.64.0.9", "169.255.0.1"]) expect(isLinkLocal(address)).toBe(false);
  });
});
