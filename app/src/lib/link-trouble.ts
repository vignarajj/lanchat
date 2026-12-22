// What one device can tell about people it cannot reach. It sees only its own links, so the side at fault is a
// likelihood: other links working points at their device, none of several working points at this one.
import type { ChannelState } from "./peer.ts";

/** A link that has not opened after this long is worth explaining. On one network it takes a few seconds. */
export const LINK_STUCK_MS = 20_000;

export interface LinkTrouble {
  /** Who cannot be reached, in the order given. */
  ids: string[];
  side: "here" | "there" | "either";
}

export function linkTrouble(
  peerIds: string[],
  states: Record<string, ChannelState>,
  stuck: Record<string, true>,
): LinkTrouble | null {
  const works = (id: string): boolean => states[id] === "open" || states[id] === "unstable";
  const ids = peerIds.filter((id) => stuck[id] && !works(id));
  if (ids.length === 0) return null;
  return { ids, side: peerIds.some(works) ? "there" : ids.length > 1 ? "here" : "either" };
}
