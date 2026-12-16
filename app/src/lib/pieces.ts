// Long messages. A message of any length is written and stored whole; on the wire it goes in
// pieces, each a normal message frame of a size every peer accepts, and is put back together at the
// other end before anything else looks at it. There is no length shown to anyone; the one cap
// (MAX_MESSAGE_BYTES) is far past anything typed or pasted and is checked quietly when sending.

import { MAX_MESSAGE_BYTES, textBytes, validText } from "./wire.ts";

/** Characters of text in one piece (UTF-16 units; at most 3 bytes each once encoded). */
export const PIECE_CHARS = 10_000;
/** A message that never completes is forgotten after this long. */
const PIECE_TTL_MS = 120_000;
/** Messages being put together at once, for one connection (whoever its pieces claim to be from). */
const OPEN_PER_SENDER = 8;
/** Messages being put together at once, all together: at most this many megabytes held. */
const OPEN_IN_ALL = 64;

/** The text in pieces of at most `PIECE_CHARS`, never cutting between the halves of a character. */
export function splitText(text: string): string[] {
  if (text.length <= PIECE_CHARS) return [text];
  const parts: string[] = [];
  for (let at = 0; at < text.length; ) {
    let end = Math.min(at + PIECE_CHARS, text.length);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--; // keep a surrogate pair together
    parts.push(text.slice(at, end));
    at = end;
  }
  return parts;
}

export interface Piece {
  id: string;
  text: string;
  part?: { i: number; n: number };
}

/**
 * The frames for one message: the frame itself when its text is short, otherwise one per piece.
 * The first carries everything but the text; the rest carry only what identifies the message.
 */
export function pieceFrames<F extends Piece>(frame: F, rest: (frame: F) => F): F[] {
  const texts = splitText(frame.text);
  if (texts.length === 1) return [frame];
  return texts.map((text, i) => ({ ...(i === 0 ? frame : rest(frame)), text, part: { i, n: texts.length } }));
}

interface Pending<F extends Piece> {
  n: number;
  texts: (string | undefined)[];
  have: number;
  bytes: number;
  first?: F;
  at: number;
}

/** Puts the pieces of a message back together, whatever order they came in and however often. */
export class PieceAssembler<F extends Piece> {
  private readonly pending = new Map<string, Pending<F>>();
  private readonly owners = new Map<string, string>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** Give it a frame; get back the whole message when this completes it, or the frame if it was never in pieces. */
  add(from: string, frame: F, owner: string = from): F | null {
    const part = frame.part;
    if (!part) return frame;
    const now = this.now();
    this.forget(now);
    const key = `${from}|${frame.id}`;
    let entry = this.pending.get(key);
    if (!entry) {
      // Counted by the connection the pieces arrive on, not by who they say they are from: one
      // connection can claim any member as the author, and each claim must not get its own room.
      let open = 0;
      for (const o of this.owners.values()) if (o === owner) open++;
      if (open >= OPEN_PER_SENDER || this.pending.size >= OPEN_IN_ALL) return null;
      entry = { n: part.n, texts: new Array<string | undefined>(part.n), have: 0, bytes: 0, at: now };
      this.pending.set(key, entry);
      this.owners.set(key, owner);
    }
    if (entry.n !== part.n || part.i >= entry.n || entry.texts[part.i] !== undefined) return null;
    if (!validText(frame.text)) return null;
    entry.bytes += textBytes(frame.text);
    if (entry.bytes > MAX_MESSAGE_BYTES) {
      this.pending.delete(key);
      this.owners.delete(key);
      return null;
    }
    entry.texts[part.i] = frame.text;
    entry.have++;
    if (part.i === 0) entry.first = frame;
    if (entry.have < entry.n || !entry.first) return null;
    this.pending.delete(key);
    this.owners.delete(key);
    const { part: _unused, ...whole } = entry.first;
    return { ...whole, text: entry.texts.join("") } as F;
  }

  private forget(now: number): void {
    for (const [key, entry] of this.pending) {
      if (now - entry.at > PIECE_TTL_MS) {
        this.pending.delete(key);
        this.owners.delete(key);
      }
    }
  }

  clear(): void {
    this.pending.clear();
    this.owners.clear();
  }
}


