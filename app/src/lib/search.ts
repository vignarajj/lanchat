// Search over the messages already in memory. Nothing leaves the device.

import { isSilent } from "./app-message.ts";
import { parseCode } from "./code.ts";
import type { MessageRecord } from "./storage.ts";

export const SEARCH_MIN = 2;
export const SEARCH_LIMIT = 50;
const BEFORE = 24;
const AFTER = 60;

export interface SearchHit {
  conversationId: string;
  messageId: string;
  ts: number;
  /** The line shown, in three parts so the match can be marked. */
  before: string;
  match: string;
  after: string;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ");

/** The words without the ``` and backtick marks that make them code. */
const unmarked = (text: string) =>
  parseCode(text)
    .map((segment) => (segment.kind === "block" ? ` ${segment.text} ` : segment.text))
    .join("");

/** Newest first. Case is ignored; the query is taken as written, not as a pattern. */
export function searchMessages(chats: Iterable<{ id: string; messages: MessageRecord[] }>, query: string, limit = SEARCH_LIMIT): SearchHit[] {
  const wanted = query.trim();
  if (wanted.length < SEARCH_MIN) return [];
  const pattern = new RegExp(wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
  const hits: SearchHit[] = [];
  for (const chat of chats) {
    for (const message of chat.messages) {
      if (message.expired || message.system || message.sticker || message.timer !== undefined || isSilent(message)) continue;
      // A query that includes the marks is still found, in the text as written.
      let text = message.text.includes("`") ? unmarked(message.text) : message.text;
      let found = pattern.exec(text);
      if (!found) found = pattern.exec((text = message.text));
      if (!found) continue;
      const start = found.index;
      const end = start + found[0].length;
      const from = Math.max(0, start - BEFORE);
      hits.push({
        conversationId: chat.id,
        messageId: message.id,
        ts: message.ts,
        before: (from > 0 ? "…" : "") + oneLine(text.slice(from, start)),
        match: oneLine(found[0]),
        after: oneLine(text.slice(end, end + AFTER)) + (text.length > end + AFTER ? "…" : ""),
      });
    }
  }
  return hits.sort((a, b) => b.ts - a.ts).slice(0, limit);
}
