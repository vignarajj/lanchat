// Two-player games (0.12), played through `app` messages with no host: every
// device keeps the same history and works the game out from it.

import type { GameKind } from "./app-message.ts";
import type { MessageRecord } from "./storage.ts";

export interface Rules {
  name: string;
  columns: number;
  rows: number;
  /** The move that playing this cell means. */
  moveFor(cell: number): number;
  /** The board after these moves, row by row (0 first player, 1 second), or null if a move is not allowed. */
  replay(moves: readonly number[]): Play | null;
}

export interface Play {
  board: (0 | 1 | null)[];
  winner: 0 | 1 | "draw" | null;
  /** Cells that make the winning line. */
  line: number[];
}

/** The first `need` in a row through `cell`, in any of the four directions. */
function lineThrough(board: (0 | 1 | null)[], columns: number, cell: number, need: number): number[] {
  const rows = board.length / columns;
  const player = board[cell];
  const x = cell % columns;
  const y = Math.floor(cell / columns);
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]] as const) {
    const line = [cell];
    for (const sign of [1, -1]) {
      for (let step = 1; ; step++) {
        const nx = x + dx * step * sign;
        const ny = y + dy * step * sign;
        if (nx < 0 || nx >= columns || ny < 0 || ny >= rows || board[ny * columns + nx] !== player) break;
        line.push(ny * columns + nx);
      }
    }
    if (line.length >= need) return line;
  }
  return [];
}

/** `place` turns a move into the cell it fills, or -1 when it is not allowed. */
function lineGame(name: string, columns: number, rows: number, need: number, place: (board: (0 | 1 | null)[], move: number) => number, moveFor: (cell: number) => number): Rules {
  return {
    name,
    columns,
    rows,
    moveFor,
    replay(moves) {
      const board: (0 | 1 | null)[] = Array(columns * rows).fill(null);
      let winner: Play["winner"] = null;
      let line: number[] = [];
      for (const [turn, move] of moves.entries()) {
        if (winner !== null) return null;
        const cell = place(board, move);
        if (cell < 0) return null;
        const player = (turn % 2) as 0 | 1;
        board[cell] = player;
        line = lineThrough(board, columns, cell, need);
        if (line.length > 0) winner = player;
        else if (turn + 1 === board.length) winner = "draw";
      }
      return { board, winner, line };
    },
  };
}

export const GAMES: Partial<Record<GameKind, Rules>> = {
  ttt: lineGame("Tic-tac-toe", 3, 3, 3, (board, move) => (move < 9 && board[move] === null ? move : -1), (cell) => cell),
  // A move is a column; the disc falls to the lowest free place in it.
  c4: lineGame(
    "Connect four",
    7,
    6,
    4,
    (board, column) => {
      if (column >= 7) return -1;
      for (let row = 5; row >= 0; row--) if (board[row * 7 + column] === null) return row * 7 + column;
      return -1;
    },
    (cell) => cell % 7,
  ),
};

export type GameStatus = "waiting" | "declined" | "cancelled" | "playing" | "won" | "draw" | "resigned";

export interface GameState {
  id: string;
  kind: GameKind;
  rules: Rules;
  /** Profile ids; the one who invited moves first. */
  players: [string, string];
  status: GameStatus;
  moves: number[];
  play: Play;
  /** Index of the player to move, while playing. */
  turn: 0 | 1;
  winner: string | null;
}

export const authorOf = (message: MessageRecord): string => message.authorId ?? message.senderId;

/** The game an invite started, as these messages have it. */
export function gameState(invite: MessageRecord, messages: readonly MessageRecord[]): GameState | null {
  const app = invite.app;
  if (app?.t !== "game-invite") return null;
  const rules = GAMES[app.game];
  const inviter = authorOf(invite);
  if (!rules || inviter === app.to) return null;
  const players: [string, string] = [inviter, app.to];
  let status: GameStatus = "waiting";
  let moves: number[] = [];
  let play = rules.replay(moves)!;
  let winner: string | null = null;

  for (const message of messages) {
    const step = message.app;
    if (!step || !("g" in step) || step.g !== invite.id) continue;
    const seat = players.indexOf(authorOf(message));
    if (seat < 0) continue;
    if (step.t === "game-reply") {
      if (seat === 1 && status === "waiting") status = step.accept ? "playing" : "declined";
    } else if (step.t === "game-end") {
      if (step.how === "cancel" && seat === 0 && status === "waiting") status = "cancelled";
      else if (step.how === "resign" && status === "playing") {
        status = "resigned";
        winner = players[1 - seat]!;
      }
    } else if (step.t === "game-move") {
      if (status !== "waiting" && status !== "playing") continue;
      // Only a longer list that carries on from ours, sent by whoever made its last move.
      if (step.m.length <= moves.length || (step.m.length - 1) % 2 !== seat) continue;
      if (moves.some((move, i) => step.m[i] !== move)) continue;
      const next = rules.replay(step.m);
      if (!next) continue;
      moves = step.m;
      play = next;
      status = next.winner === null ? "playing" : next.winner === "draw" ? "draw" : "won";
      if (typeof next.winner === "number") winner = players[next.winner]!;
    }
  }
  return { id: invite.id, kind: app.game, rules, players, status, moves, play, turn: (moves.length % 2) as 0 | 1, winner };
}

/** What the chat list should say when a step from someone else concerns me, or null. */
export function stepNotice(messages: readonly MessageRecord[], step: MessageRecord, me: string): string | null {
  const app = step.app;
  if (!app || !("g" in app)) return null;
  const invite = messages.find((m) => m.id === app.g);
  if (!invite) return null;
  const before = gameState(invite, messages);
  const after = gameState(invite, [...messages, step]);
  if (!before || !after || !after.players.includes(me)) return null;
  if (before.status === after.status && before.moves.length === after.moves.length) return null;
  const name = after.rules.name;
  if (after.status === "playing") return after.players[after.turn] === me ? `Your turn in ${name}` : null;
  if (after.status === "declined") return `${name}: invite declined`;
  return after.status === "cancelled" ? `${name}: invite withdrawn` : `${name} is over`;
}

/** The chat-list line for an invite. Its message text is written for versions that cannot show the game. */
export function invitePreview(app: MessageRecord["app"]): string | null {
  return app?.t === "game-invite" ? `${GAMES[app.game]?.name ?? "Game"} invite` : null;
}

/**
 * The chat-list line after a step of my own, or null to leave it. Only a line that was about this game is
 * changed, so my winning move or resignation does not leave "Your turn" behind.
 */
export function ownStepPreview(current: string, messages: readonly MessageRecord[], step: MessageRecord, me: string): string | null {
  const app = step.app;
  if (!app || !("g" in app)) return null;
  const invite = messages.find((m) => m.id === app.g);
  const after = invite ? gameState(invite, [...messages, step]) : null;
  if (!after) return null;
  const name = after.rules.name;
  if (current !== `Your turn in ${name}` && current !== `${name}: their turn`) return null;
  if (after.status === "playing") return after.players[after.turn] === me ? null : `${name}: their turn`;
  return `${name} is over`;
}
