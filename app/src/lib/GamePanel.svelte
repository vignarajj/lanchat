<script lang="ts">
  // Pick a game and, in a group, the one person to play it with; or roll a die or toss a coin.
  import type { AppPayload, GameKind } from "./app-message.ts";
  import { rollDie, tossCoin } from "./chance.ts";
  import { GAMES } from "./games.ts";

  let { opponents, timerOn, onapp, onsend, onclose }: {
    opponents: { id: string; nick: string }[];
    /** A disappearing timer is on, so nothing can be played here. */
    timerOn: boolean;
    onapp: (app: AppPayload, text: string) => void;
    onsend: (text: string) => void;
    onclose: () => void;
  } = $props();

  let chosen = $state("");
  const opponent = $derived(opponents.find((o) => o.id === chosen) ?? opponents[0]);
  const games = Object.entries(GAMES) as [GameKind, NonNullable<(typeof GAMES)[GameKind]>][];

  function chance(result: string): void {
    onsend(result);
    onclose();
  }

  function invite(game: GameKind, name: string): void {
    if (!opponent) return;
    onapp({ t: "game-invite", game, to: opponent.id }, `${name} invite (update LAN Chat to play)`);
    onclose();
  }
</script>

<div class="card mb-2 space-y-2 bg-surface-1 p-3" role="group" aria-label="Play a game">
  {#if timerOn}
    <p class="text-sm">Turn off disappearing messages to play here.</p>
  {:else if !opponent}
    <p class="text-sm">There is nobody to play with in this group.</p>
  {:else}
    {#if opponents.length > 1}
      <label class="flex items-center gap-2 text-sm">
        Play with
        <select class="field min-h-9 flex-1 py-1" value={opponent.id} onchange={(e) => (chosen = e.currentTarget.value)}>
          {#each opponents as person (person.id)}<option value={person.id}>{person.nick}</option>{/each}
        </select>
      </label>
    {:else}
      <p class="text-sm">Play with <span class="font-semibold">{opponent.nick}</span></p>
    {/if}
    <div class="flex flex-wrap gap-2">
      {#each games as [kind, rules] (kind)}
        <button type="button" class="btn btn-secondary btn-sm" onclick={() => invite(kind, rules.name)}>{rules.name}</button>
      {/each}
    </div>
  {/if}
  <div class="flex flex-wrap gap-2 border-t border-line pt-2">
    <button type="button" class="btn btn-secondary btn-sm" onclick={() => chance(rollDie())}>Roll a die</button>
    <button type="button" class="btn btn-secondary btn-sm" onclick={() => chance(tossCoin())}>Toss a coin</button>
  </div>
  <button type="button" class="btn btn-ghost btn-sm" onclick={onclose}>Close</button>
</div>
