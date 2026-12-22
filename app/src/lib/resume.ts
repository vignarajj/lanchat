// The room this tab is in, so that a reload goes back to it instead of to the
// join screen. sessionStorage: it survives a reload and ends with the tab.
//
// No passcode is kept. A room that is still alive lets its members back in
// without one, and an emptied room starts again without one.

export const RESUME_KEY = "lanchat.resume.v1";

export const RESUME_TABS = ["chats", "groups", "people", "files", "notes", "settings"] as const;
export type ResumeTab = (typeof RESUME_TABS)[number];

export interface Resume {
  /** Signaling server address. */
  url: string;
  room: string;
  tab: ResumeTab;
  /** The open conversation, if any. */
  chat: string | null;
  /** Whether a phone was showing the chat itself rather than the list. */
  chatOpen: boolean;
  /** The announcement this person pinned as owner, or "". */
  pinned: string;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function tabStorage(): StorageLike | null {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch {
    return null; // storage denial (private mode / blocked cookies)
  }
}

export function loadResume(storage: StorageLike | null = tabStorage()): Resume | null {
  try {
    const parsed = JSON.parse(storage?.getItem(RESUME_KEY) ?? "null") as Partial<Resume> | null;
    if (!parsed || typeof parsed.url !== "string" || !parsed.url) return null;
    if (typeof parsed.room !== "string" || !/^[A-Z0-9]{6}$/.test(parsed.room)) return null;
    return {
      url: parsed.url,
      room: parsed.room,
      tab: RESUME_TABS.find((t) => t === parsed.tab) ?? "chats",
      chat: typeof parsed.chat === "string" && parsed.chat ? parsed.chat : null,
      chatOpen: parsed.chatOpen === true,
      pinned: typeof parsed.pinned === "string" ? parsed.pinned : "",
    };
  } catch {
    return null;
  }
}

export function saveResume(resume: Resume, storage: StorageLike | null = tabStorage()): void {
  try {
    storage?.setItem(RESUME_KEY, JSON.stringify(resume));
  } catch {
    // Without it a reload returns to the join screen, as before.
  }
}

export function clearResume(storage: StorageLike | null = tabStorage()): void {
  try {
    storage?.removeItem(RESUME_KEY);
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}
