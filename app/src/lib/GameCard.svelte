<script lang="ts">
  // One game in the chat: the invite, the board and what you can do now.
  import type { AppPayload } from "./app-message.ts";
  import { gameState } from "./games.ts";
  import type { MessageRecord } from "./storage.ts";

  let { invite, messages, me, nameOf, disabled, onapp }: {
    invite: MessageRecord;
    messages: MessageRecord[];
    me: string;
    nameOf: (profileId: string) => string;
    /** Nothing can be sent from this chat now. */
    disabled: boolean;
    onapp: (app: AppPayload, text: string) => void;
  } = $props();

  const game = $derived(gameState(invite, messages));
  const seat = $derived(game ? game.players.indexOf(me) : -1);
  const myTurn = $derived(game?.status === "playing" && game.turn === seat);
  const who = (id: string) => (id === me ? "You" : nameOf(id));

  const status = $derived.by(() => {
    if (!game) return "";
    const [first, second] = game.players;
    switch (game.status) {
      case "waiting":
        return seat === 1 ? `${nameOf(first)} invites you` : `Waiting for ${who(second)}`;
      case "declined":
        return "Invite declined";
      case "cancelled":
        return "Invite withdrawn";
      case "playing":
        return myTurn ? "Your turn" : `${nameOf(game.players[game.turn])}’s turn`;
      case "draw":
        return "A draw";
      case "resigned":
      case "won":
        return game.winner === me ? "You won" : `${nameOf(game.winner!)} won`;
    }
  });

  function move(cell: number): void {
    if (!game || !myTurn || disabled) return;
    const next = [...game.moves, game.rules.moveFor(cell)];
    if (game.rules.replay(next)) onapp({ t: "game-move", g: game.id, m: next }, `${game.rules.name} move`);
  }

  function reply(accept: boolean): void {
    if (game) onapp({ t: "game-reply", g: game.id, accept }, `${game.rules.name}: ${accept ? "accepted" : "declined"}`);
  }

  function end(how: "cancel" | "resign"): void {
    if (game) onapp({ t: "game-end", g: game.id, how }, `${game.rules.name}: ${how === "resign" ? "resigned" : "withdrawn"}`);
  }

  function rematch(): void {
    if (!game || invite.app?.t !== "game-invite") return;
    onapp({ t: "game-invite", game: game.kind, to: game.players[1 - seat]! }, `${game.rules.name} invite (update LAN Chat to play)`);
  }

  const discs = $derived(game?.kind === "c4");
  const marks = $derived(discs ? (["blue", "red"] as const) : (["✕", "◯"] as const));
  const mark = (player: 0 | 1 | null) => (player === null ? "" : marks[player]);
</script>

{#if game}
  <div class="card max-w-full bg-surface-1 {discs ? 'w-[22rem] p-2' : 'w-72 p-3'}" role="group" aria-label="{game.rules.name} game">
    <p class="text-sm font-semibold">{game.rules.name}</p>
    <p class="text-xs text-ink-dim">{who(game.players[0])} ({marks[0]}) and {who(game.players[1])} ({marks[1]})</p>
    <p class="mt-1 text-sm {myTurn ? 'font-bold' : ''}" role="status">{status}</p>
    {#if game.status !== "waiting" && game.status !== "declined" && game.status !== "cancelled"}
      <div class="mt-2 grid {discs ? 'gap-0.5' : 'gap-1'}" style="grid-template-columns: repeat({game.rules.columns}, minmax(0, 1fr))">
        {#each game.play.board as player, cell (cell)}
          <button
            type="button"
            class="grid aspect-square place-items-center rounded-lg border border-line-strong text-3xl font-bold {player === 0 ? 'text-info' : 'text-bad'} {game.play.line.includes(cell) ? 'bg-surface-3' : 'bg-surface-2'}"
            disabled={!myTurn || disabled || player !== null}
            aria-label="Row {Math.floor(cell / game.rules.columns) + 1}, column {(cell % game.rules.columns) + 1}{player === null ? '' : `, ${mark(player)}`}"
            onclick={() => move(cell)}
          >{#if !discs}{mark(player)}{:else if player !== null}<span class="size-3/4 rounded-full {player === 0 ? 'bg-info' : 'bg-bad'}"></span>{/if}</button>
        {/each}
      </div>
    {/if}
    {#if seat >= 0 && !disabled}
      <div class="mt-2 flex flex-wrap gap-2">
        {#if game.status === "waiting" && seat === 1}
          <button type="button" class="btn btn-primary btn-sm" onclick={() => reply(true)}>Accept</button>
          <button type="button" class="btn btn-ghost btn-sm" onclick={() => reply(false)}>Decline</button>
        {:else if game.status === "waiting"}
          <button type="button" class="btn btn-ghost btn-sm" onclick={() => end("cancel")}>Withdraw</button>
        {:else if game.status === "playing"}
          <button type="button" class="btn btn-ghost btn-sm" onclick={() => end("resign")}>Resign</button>
        {:else if game.status === "won" || game.status === "draw" || game.status === "resigned"}
          <button type="button" class="btn btn-secondary btn-sm" onclick={rematch}>Rematch</button>
        {/if}
      </div>
    {/if}
  </div>
{/if}
