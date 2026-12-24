// The optional `app` field on a chat message (0.12): games and polls; reactions since 0.13.
//
// It rides inside `msg` and `group-msg`, so it is queued, acknowledged and
// caught up like any message. Older versions drop the field and show the
// message's text. Everything here comes from another device and is checked.

import { REACTIONS } from "./reaction-set.ts";

/** Most bytes an `app` field may take in a frame. */
export const APP_MAX_BYTES = 4 * 1024;
export const GAME_MOVES_MAX = 64;
export const POLL_QUESTION_MAX = 200;
export const POLL_OPTION_MAX = 80;
export const POLL_OPTIONS_MAX = 6;

export type GameKind = "ttt" | "c4";

export type AppPayload =
  /** `to` is the profile id of the one person invited. The message id is the game's id. */
  | { t: "game-invite"; game: GameKind; to: string }
  | { t: "game-reply"; g: string; accept: boolean }
  /** The whole list of moves so far, so any one of these rebuilds the game. */
  | { t: "game-move"; g: string; m: number[] }
  | { t: "game-end"; g: string; how: "cancel" | "resign" }
  /** The message id is the poll's id. */
  | { t: "poll"; q: string; o: string[] }
  | { t: "vote"; p: string; c: number }
  | { t: "poll-close"; p: string }
  /** `m` is the message reacted to; an empty `e` takes the reaction back. */
  | { t: "react"; m: string; e: string };

const isText = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;

const isSmall = (value: unknown, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value < max;

/** A clean copy with only the known fields, or null. */
export function parseApp(value: unknown): AppPayload | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  let app: AppPayload;
  switch (o.t) {
    case "game-invite":
      if ((o.game !== "ttt" && o.game !== "c4") || !isText(o.to, 64)) return null;
      app = { t: o.t, game: o.game, to: o.to };
      break;
    case "game-reply":
      if (!isText(o.g, 64) || typeof o.accept !== "boolean") return null;
      app = { t: o.t, g: o.g, accept: o.accept };
      break;
    case "game-move": {
      const m = o.m;
      if (!isText(o.g, 64) || !Array.isArray(m) || m.length === 0 || m.length > GAME_MOVES_MAX) return null;
      if (!m.every((move) => isSmall(move, 100))) return null;
      app = { t: o.t, g: o.g, m: [...(m as number[])] };
      break;
    }
    case "game-end":
      if (!isText(o.g, 64) || (o.how !== "cancel" && o.how !== "resign")) return null;
      app = { t: o.t, g: o.g, how: o.how };
      break;
    case "poll": {
      const options = o.o;
      if (!isText(o.q, POLL_QUESTION_MAX) || !Array.isArray(options)) return null;
      if (options.length < 2 || options.length > POLL_OPTIONS_MAX) return null;
      if (!options.every((option) => isText(option, POLL_OPTION_MAX))) return null;
      app = { t: o.t, q: o.q, o: [...(options as string[])] };
      break;
    }
    case "vote":
      if (!isText(o.p, 64) || !isSmall(o.c, POLL_OPTIONS_MAX)) return null;
      app = { t: o.t, p: o.p, c: o.c };
      break;
    case "poll-close":
      if (!isText(o.p, 64)) return null;
      app = { t: o.t, p: o.p };
      break;
    case "react":
      if (!isText(o.m, 64) || (o.e !== "" && !(REACTIONS as readonly unknown[]).includes(o.e))) return null;
      app = { t: o.t, m: o.m, e: o.e as string };
      break;
    default:
      return null;
  }
  return new TextEncoder().encode(JSON.stringify(app)).length <= APP_MAX_BYTES ? app : null;
}

/**
 * A step in a game or poll, or a reaction, not something said: no line in the chat, no preview,
 * no unread, no sound, not searched. Invites and polls are ordinary messages.
 */
export function isSilent(message: { app?: AppPayload }): boolean {
  const app = message.app;
  return app !== undefined && app.t !== "game-invite" && app.t !== "poll";
}

/** Older clients display this instead of the reaction. Never include the source message. */
export function reactionText(emoji: string): string {
  return emoji ? `Reacted ${emoji}` : "Removed a reaction";
}
