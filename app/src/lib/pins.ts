// Pinned chats (0.12): they stay at the top of the list.

export const PINS_MAX = 5;

interface Listed {
  pinnedAt?: number;
  lastMessageAt: number;
  updatedAt: number;
}

/** Pinned first, then newest; pinned chats are ordered among themselves by activity too. */
export function byListOrder(a: Listed, b: Listed): number {
  return Number(b.pinnedAt !== undefined) - Number(a.pinnedAt !== undefined) || b.lastMessageAt - a.lastMessageAt || b.updatedAt - a.updatedAt;
}
