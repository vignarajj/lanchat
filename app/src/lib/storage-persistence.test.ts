import { describe, expect, it } from "vitest";
import {
  NOTICE_AFTER_OPENS,
  NOTICE_QUIET_MS,
  checkPersistence,
  dismissNotice,
  readRecord,
  shouldAsk,
  shouldShowNotice,
  type PersistenceApi,
} from "./storage-persistence.ts";

function memory(initial: Record<string, string> = {}) {
  const kept = new Map(Object.entries(initial));
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), kept };
}

const api = (state: { persisted: boolean; grants: boolean }): PersistenceApi & { asked: number } => {
  const self = {
    asked: 0,
    persisted: async () => state.persisted,
    persist: async () => {
      self.asked += 1;
      if (state.grants) state.persisted = true;
      return state.grants;
    },
  };
  return self;
};

describe("shouldAsk", () => {
  it("asks on the first opens, then every fifth", () => {
    expect([1, 2, 3, 4, 5, 6, 9, 10, 11, 15].map(shouldAsk)).toEqual([true, true, true, false, true, false, false, true, false, true]);
  });
});

describe("shouldShowNotice", () => {
  const fresh = { opens: NOTICE_AFTER_OPENS, dismissedAt: 0 };
  it("shows only when the browser said no, after a few opens", () => {
    expect(shouldShowNotice(fresh, false, 1000)).toBe(true);
    expect(shouldShowNotice({ opens: NOTICE_AFTER_OPENS - 1, dismissedAt: 0 }, false, 1000)).toBe(false);
    expect(shouldShowNotice(fresh, true, 1000)).toBe(false);
    expect(shouldShowNotice(fresh, null, 1000)).toBe(false);
  });
  it("stays away for two weeks after a dismissal, then returns", () => {
    const dismissed = { opens: 9, dismissedAt: 5000 };
    expect(shouldShowNotice(dismissed, false, 5000 + NOTICE_QUIET_MS - 1)).toBe(false);
    expect(shouldShowNotice(dismissed, false, 5000 + NOTICE_QUIET_MS)).toBe(true);
  });
});

describe("readRecord", () => {
  it("survives anything that is not a record", () => {
    for (const bad of ["", "null", "[]", "{", '{"opens":"x"}', '{"opens":-4,"dismissedAt":"?"}']) {
      expect(readRecord(memory({ "lanchat.storage-persistence": bad }))).toEqual({ opens: 0, dismissedAt: 0 });
    }
    expect(readRecord(memory())).toEqual({ opens: 0, dismissedAt: 0 });
  });
});

describe("checkPersistence", () => {
  it("counts each open, and asks the browser while it has not agreed", async () => {
    const store = memory();
    const browser = api({ persisted: false, grants: false });
    for (let i = 0; i < 4; i++) await checkPersistence(browser, store);
    expect(readRecord(store).opens).toBe(4);
    expect(browser.asked).toBe(3); // opens 1, 2, 3; not 4
  });

  it("stops asking once the browser agrees", async () => {
    const store = memory();
    const browser = api({ persisted: false, grants: true });
    expect((await checkPersistence(browser, store)).persisted).toBe(true);
    await checkPersistence(browser, store);
    await checkPersistence(browser, store);
    expect(browser.asked).toBe(1);
  });

  it("reports no when the browser refuses", async () => {
    const result = await checkPersistence(api({ persisted: false, grants: false }), memory());
    expect(result.persisted).toBe(false);
  });

  it("reports unknown when the browser has no such feature or it throws", async () => {
    expect((await checkPersistence(undefined, memory())).persisted).toBeNull();
    expect((await checkPersistence({}, memory())).persisted).toBeNull();
    const broken: PersistenceApi = { persisted: async () => { throw new Error("blocked"); } };
    expect((await checkPersistence(broken, memory())).persisted).toBeNull();
  });

  it("still counts the open when local storage cannot be written", async () => {
    const blocked = { getItem: () => null, setItem: () => { throw new Error("full"); } };
    const result = await checkPersistence(api({ persisted: false, grants: false }), blocked);
    expect(result.record.opens).toBe(1);
  });
});

describe("dismissNotice", () => {
  it("remembers when, and keeps the count", () => {
    const store = memory({ "lanchat.storage-persistence": JSON.stringify({ opens: 6, dismissedAt: 0 }) });
    expect(dismissNotice(store, 12345)).toEqual({ opens: 6, dismissedAt: 12345 });
    expect(readRecord(store)).toEqual({ opens: 6, dismissedAt: 12345 });
  });
});
