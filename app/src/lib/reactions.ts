// Emoji reactions (0.13): a silent step like a vote. Each person's newest choice on a message counts.

import { authorOf } from "./games.ts";
import type { MessageRecord } from "./storage.ts";

import { REACTIONS } from "./reaction-set.ts";

export { REACTIONS };

export interface Reaction {
  emoji: string;
  /** Profile ids, in a stable order. */
  who: string[];
}

/** The reactions on each message that has any. */
export function reactionsByMessage(messages: readonly MessageRecord[]): Map<string, Reaction[]> {
  const latest = new Map<string, Map<string, { seq: number; emoji: string }>>();
  for (const message of messages) {
    const app = message.app;
    if (app?.t !== "react") continue;
    const person = authorOf(message);
    let people = latest.get(app.m);
    if (!people) latest.set(app.m, (people = new Map()));
    if ((people.get(person)?.seq ?? -1) < message.seq) people.set(person, { seq: message.seq, emoji: app.e });
  }
  const out = new Map<string, Reaction[]>();
  for (const [id, people] of latest) {
    const list = REACTIONS.map((emoji) => ({ emoji: emoji as string, who: [...people].filter(([, r]) => r.emoji === emoji).map(([p]) => p).sort() }))
      .filter((reaction) => reaction.who.length > 0);
    if (list.length > 0) out.set(id, list);
  }
  return out;
}
