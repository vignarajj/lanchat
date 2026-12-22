<script lang="ts">
  // One poll in a group: the choices, who voted, and your vote.
  import type { AppPayload } from "./app-message.ts";
  import { pollState } from "./polls.ts";
  import type { MessageRecord } from "./storage.ts";

  let { poll, messages, members, me, nameOf, disabled, onapp }: {
    poll: MessageRecord;
    messages: MessageRecord[];
    members: string[];
    me: string;
    nameOf: (profileId: string) => string;
    disabled: boolean;
    onapp: (app: AppPayload, text: string) => void;
  } = $props();

  const state = $derived(pollState(poll, messages, members));
  const names = (ids: string[]) => ids.map((id) => (id === me ? "You" : nameOf(id))).join(", ");
</script>

{#if state}
  <div class="card w-80 max-w-full bg-surface-1 p-3" role="group" aria-label="Poll">
    <p class="text-sm font-semibold break-words">{state.question}</p>
    <p class="text-xs text-ink-dim">
      {state.maker === me ? "Your" : `${nameOf(state.maker)}’s`} poll · {state.total} voted{state.closed ? " · closed" : ""}
    </p>
    <ul class="mt-2 space-y-1.5">
      {#each state.options as option, index (index)}
        {@const mine = option.voters.includes(me)}
        <li>
          <button
            type="button"
            class="w-full rounded-lg border px-2.5 py-2 text-left {mine ? 'border-ink' : 'border-line-strong'} bg-surface-2"
            disabled={disabled || state.closed || mine}
            aria-pressed={mine}
            onclick={() => onapp({ t: "vote", p: state.id, c: index }, `Voted: ${option.text}`)}
          >
            <span class="flex justify-between gap-2 text-sm">
              <span class="min-w-0 break-words {mine ? 'font-bold' : ''}">{option.text}</span>
              <span class="tabular-nums">{option.voters.length}</span>
            </span>
            <span class="mt-1 block h-1 overflow-hidden rounded-full bg-surface-3">
              <span class="block h-full bg-info" style="width: {state.total ? (option.voters.length / state.total) * 100 : 0}%"></span>
            </span>
            {#if option.voters.length > 0}
              <span class="mt-1 block text-xs break-words text-ink-dim">{names(option.voters)}</span>
            {/if}
          </button>
        </li>
      {/each}
    </ul>
    {#if state.maker === me && !state.closed && !disabled}
      <button type="button" class="btn btn-ghost btn-sm mt-2" onclick={() => onapp({ t: "poll-close", p: state.id }, "Poll closed")}>Close poll</button>
    {/if}
  </div>
{/if}
