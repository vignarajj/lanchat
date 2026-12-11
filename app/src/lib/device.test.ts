import { describe, expect, it } from "vitest";
import { PHONE_MAX_FILE_BYTES, fileLimits, isPhone } from "./device.ts";

const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15";

describe("device limits", () => {
  it("knows phones and tablets", () => {
    expect(isPhone({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" })).toBe(true);
    expect(isPhone({ userAgent: "Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile Safari/537.36" })).toBe(true);
    expect(isPhone({ userAgent: "x", userAgentData: { mobile: true } })).toBe(true);
    expect(isPhone({ userAgent: mac, maxTouchPoints: 5 })).toBe(true); // iPad
    expect(isPhone({ userAgent: mac, maxTouchPoints: 0 })).toBe(false);
    expect(isPhone({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", maxTouchPoints: 10 })).toBe(false);
  });

  it("takes the smaller of the admin's limit and the device's", () => {
    const mib = 1024 * 1024;
    expect(fileLimits(false, true, 10 * mib)).toEqual({ send: 10 * mib, receive: 10 * mib });
    expect(fileLimits(true, true, 500 * mib)).toEqual({ send: PHONE_MAX_FILE_BYTES, receive: PHONE_MAX_FILE_BYTES });
    expect(fileLimits(false, false, 500 * mib)).toEqual({ send: 500 * mib, receive: PHONE_MAX_FILE_BYTES });
  });

  it("holds phones to 100 MiB and leaves computers unlimited", () => {
    expect(fileLimits(true, true)).toEqual({ send: PHONE_MAX_FILE_BYTES, receive: PHONE_MAX_FILE_BYTES });
    expect(fileLimits(false, true)).toEqual({ send: Number.MAX_SAFE_INTEGER, receive: Number.MAX_SAFE_INTEGER });
    expect(fileLimits(false, false)).toEqual({ send: Number.MAX_SAFE_INTEGER, receive: PHONE_MAX_FILE_BYTES });
  });
});
