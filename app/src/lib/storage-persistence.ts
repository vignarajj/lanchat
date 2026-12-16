// Whether the browser promises to keep this app's data. By default a browser may delete a site's
// storage when the disk runs low, and it does not say so. We ask it to keep ours (it answers from
// its own rules, often after the app has been used a few times), and when it still says no we tell
// the person, with a way to keep a copy (Export).

const KEY = "lanchat.storage-persistence";
const DAY = 86_400_000;

export interface PersistenceRecord {
  /** Times the app has been opened in this browser. */
  opens: number;
  /** When the person dismissed the notice, if they did (ms since 1970). */
  dismissedAt: number;
}

/** Opens before the notice may appear: a first visit that never comes back needs no warning. */
export const NOTICE_AFTER_OPENS = 3;
/** After a dismissal the notice stays away this long. */
export const NOTICE_QUIET_MS = 14 * DAY;

/**
 * Whether to ask the browser again on this open. Browsers often grant on engagement, so we ask on
 * the first few opens and then every fifth, not on every one.
 */
export function shouldAsk(opens: number): boolean {
  return opens <= NOTICE_AFTER_OPENS || opens % 5 === 0;
}

/** Whether to show the notice. `persisted` is null when the browser cannot say. */
export function shouldShowNotice(record: PersistenceRecord, persisted: boolean | null, now: number): boolean {
  if (persisted !== false) return false;
  if (record.opens < NOTICE_AFTER_OPENS) return false;
  return record.dismissedAt === 0 || now - record.dismissedAt >= NOTICE_QUIET_MS;
}

export function readRecord(store: Pick<Storage, "getItem">): PersistenceRecord {
  try {
    const raw = JSON.parse(store.getItem(KEY) ?? "null") as Partial<PersistenceRecord> | null;
    const opens = Number(raw?.opens);
    const dismissedAt = Number(raw?.dismissedAt);
    return {
      opens: Number.isInteger(opens) && opens >= 0 ? opens : 0,
      dismissedAt: Number.isFinite(dismissedAt) && dismissedAt > 0 ? dismissedAt : 0,
    };
  } catch {
    return { opens: 0, dismissedAt: 0 };
  }
}

export function writeRecord(store: Pick<Storage, "setItem">, record: PersistenceRecord): void {
  try {
    store.setItem(KEY, JSON.stringify(record));
  } catch {
    // Storage may be full or blocked; the next open starts again from what it can read.
  }
}

export interface PersistenceApi {
  persisted?: () => Promise<boolean>;
  persist?: () => Promise<boolean>;
}

export interface PersistenceCheck {
  /** null: this browser cannot say. */
  persisted: boolean | null;
  record: PersistenceRecord;
}

/** One open of the app: count it, and ask the browser to keep the data if it has not yet. */
export async function checkPersistence(
  api: PersistenceApi | undefined,
  store: Pick<Storage, "getItem" | "setItem">,
): Promise<PersistenceCheck> {
  const record = { ...readRecord(store) };
  record.opens += 1;
  writeRecord(store, record);
  if (!api || typeof api.persisted !== "function") return { persisted: null, record };
  try {
    if (await api.persisted()) return { persisted: true, record };
    if (typeof api.persist === "function" && shouldAsk(record.opens)) {
      return { persisted: await api.persist(), record };
    }
    return { persisted: false, record };
  } catch {
    return { persisted: null, record };
  }
}

/** The person closed the notice: it stays away for a while. */
export function dismissNotice(store: Pick<Storage, "getItem" | "setItem">, now: number): PersistenceRecord {
  const record = { ...readRecord(store), dismissedAt: now };
  writeRecord(store, record);
  return record;
}
