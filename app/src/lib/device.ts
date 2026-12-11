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

/** The smaller of what this device can take and what the admin allows. */
export function fileLimits(phone: boolean, hasDisk: boolean, allowed = Number.MAX_SAFE_INTEGER): FileLimits {
  const send = phone ? PHONE_MAX_FILE_BYTES : Number.MAX_SAFE_INTEGER;
  const receive = phone || !hasDisk ? PHONE_MAX_FILE_BYTES : Number.MAX_SAFE_INTEGER;
  return { send: Math.min(send, allowed), receive: Math.min(receive, allowed) };
}
