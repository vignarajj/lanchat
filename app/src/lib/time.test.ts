import { describe, expect, it } from "vitest";
import { clockTime, dayLabel, listStamp } from "./time.ts";

const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();
// A Thursday.
const now = at(2026, 12, 10, 15, 30);
const plain = (text: string) => text.replace(/\s/g, " ");

describe("clockTime", () => {
  it("uses a 12-hour clock, with 12 for noon and midnight", () => {
    expect(plain(clockTime(at(2026, 12, 10, 17, 5), "en-US"))).toBe("5:05 PM");
    expect(plain(clockTime(at(2026, 12, 10, 12, 0), "en-US"))).toBe("12:00 PM");
    expect(plain(clockTime(at(2026, 12, 10, 0, 7), "en-US"))).toBe("12:07 AM");
  });
});

describe("dayLabel", () => {
  it("names today and yesterday by calendar day, not by hours", () => {
    expect(dayLabel(at(2026, 12, 10, 0, 1), now, "en-US")).toBe("Today");
    expect(dayLabel(at(2026, 12, 9, 23, 59), now, "en-US")).toBe("Yesterday");
  });

  it("gives older days a date, with the year only for another year", () => {
    expect(dayLabel(at(2026, 12, 7), now, "en-US")).toBe("Monday, Dec 7");
    expect(dayLabel(at(2025, 12, 7), now, "en-US")).toBe("Sunday, Dec 7, 2025");
  });
});

describe("listStamp", () => {
  it("goes from a time to a day name to a date as the message ages", () => {
    expect(plain(listStamp(at(2026, 12, 10, 9, 4), now, "en-US"))).toBe("9:04 AM");
    expect(listStamp(at(2026, 12, 9), now, "en-US")).toBe("Yesterday");
    expect(listStamp(at(2026, 12, 4), now, "en-US")).toBe("Friday");
    expect(listStamp(at(2026, 12, 3), now, "en-US")).toBe("Dec 3");
    expect(listStamp(at(2025, 12, 3), now, "en-US")).toBe("Dec 3, 2025");
  });

  it("shows nothing for a conversation with no time", () => {
    expect(listStamp(0, now, "en-US")).toBe("");
  });
});
