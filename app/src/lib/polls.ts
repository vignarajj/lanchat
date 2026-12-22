// Polls in groups (0.12): a poll is a message, a vote and the close are silent
// steps, and every device counts them the same way.

import { authorOf } from "./games.ts";
import type { MessageRecord } from "./storage.ts";

export interface PollState {
  id: string;
  question: string;
  maker: string;
  closed: boolean;
  options: { text: string; voters: string[] }[];
  /** How many people have voted. */
  total: number;
}

export function pollState(poll: MessageRecord, messages: readonly MessageRecord[], members: readonly string[]): PollState | null {
  const app = poll.app;
  if (app?.t !== "poll") return null;
  const maker = authorOf(poll);
  // The group's counter moves past everything a member has seen, so a vote cast after seeing
  // the close is numbered higher than it, on every device.
  let closedAt = Infinity;
  for (const message of messages) {
    if (message.app?.t === "poll-close" && message.app.p === poll.id && authorOf(message) === maker) {
      closedAt = Math.min(closedAt, message.relaySeq ?? 0);
    }
  }
  const latest = new Map<string, { seq: number; choice: number }>();
  for (const message of messages) {
    const vote = message.app;
    if (vote?.t !== "vote" || vote.p !== poll.id || vote.c >= app.o.length) continue;
    const voter = authorOf(message);
    if (!members.includes(voter) || (message.relaySeq ?? 0) > closedAt) continue;
    if ((latest.get(voter)?.seq ?? -1) < message.seq) latest.set(voter, { seq: message.seq, choice: vote.c });
  }
  const options = app.o.map((text) => ({ text, voters: [] as string[] }));
  for (const [voter, { choice }] of latest) options[choice]!.voters.push(voter);
  for (const option of options) option.voters.sort();
  return { id: poll.id, question: app.q, maker, closed: closedAt !== Infinity, options, total: latest.size };
}
