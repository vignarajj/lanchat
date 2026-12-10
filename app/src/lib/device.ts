// What this device can be asked to take. Phones are held to a limit; a
// computer has none of its own as long as it can write files to disk.

export const PHONE_MAX_FILE_BYTES = 100 * 1024 * 1024;

export interface NavigatorLike {
  userAgent: string;
  maxTouchPoints?: number;
  userAgentData?: { mobile?: boolean };
}

/** Phones and tablets. */
export function isPhone(nav: NavigatorLike): boolean {
  if (nav.userAgentData?.mobile) return true;
  if (/Android|iPhone|iPad|iPod|Mobile/.test(nav.userAgent)) return true;
  // iPadOS says it is a Mac.
  return /Macintosh/.test(nav.userAgent) && (nav.maxTouchPoints ?? 0) > 1;
}

export interface FileLimits {
  send: number;
  receive: number;
}

export function fileLimits(phone: boolean, hasDisk: boolean): FileLimits {
  if (phone) return { send: PHONE_MAX_FILE_BYTES, receive: PHONE_MAX_FILE_BYTES };
  return { send: Number.MAX_SAFE_INTEGER, receive: hasDisk ? Number.MAX_SAFE_INTEGER : PHONE_MAX_FILE_BYTES };
}
