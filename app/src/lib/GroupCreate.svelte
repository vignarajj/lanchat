<script lang="ts">
  import type { PeerInfo } from "@protocol";
  import type { RemotePeer } from "./messaging.ts";
  import Avatar from "./Avatar.svelte";
  import { modalFocus } from "./focus.ts";
  import Icon from "./Icon.svelte";

  let { peers, selfId, profiles, oncreate, oncancel }: {
    peers: PeerInfo[];
    selfId: string;
    profiles: Record<string, RemotePeer>;
    oncreate: (name: string, memberProfileIds: string[]) => Promise<void>;
    oncancel: () => void;
  } = $props();

  let name = $state("");
  let selected = $state<string[]>([]);
  let error = $state("");

  const candidates = $derived(
    peers
      .filter((p) => p.id !== selfId)
      .map((p) => ({ peer: p, profile: profiles[p.id] }))
      .filter((entry) => entry.profile !== undefined),
  );

  function toggle(profileId: string): void {
    selected = selected.includes(profileId)
      ? selected.filter((id) => id !== profileId)
      : [...selected, profileId];
  }

  async function submit(): Promise<void> {
    error = "";
    if (selected.length < 2 || selected.length > 4) {
      error = "Choose 2–4 other online peers.";
      return;
    }
    try {
      await oncreate(name, selected);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Escape") oncancel();
  }
</script>

<svelte:window onkeydown={keydown} />

<div class="fixed inset-0 z-50 grid animate-fade place-items-end bg-black/60 backdrop-blur-sm sm:place-items-center sm:p-4" role="presentation">
  <div
    class="flex max-h-[90dvh] w-full animate-rise flex-col rounded-t-card border border-line-strong bg-surface-1 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-md sm:rounded-card sm:p-6"
    use:modalFocus
    role="dialog"
    aria-modal="true"
    aria-labelledby="group-create-title"
  >
    <div class="flex items-start gap-3">
      <span class="chip size-11 text-hue-violet"><Icon name="groups" size={22} /></span>
      <div class="min-w-0 flex-1">
        <h2 id="group-create-title" class="text-lg font-semibold tracking-tight">New group</h2>
        <p class="text-xs text-ink-dim">Pick 2–4 people who are online. You host it; if you leave, it ends.</p>
      </div>
      <button class="grid size-8 place-items-center rounded-lg text-ink-dim hover:bg-surface-2 hover:text-ink" onclick={oncancel} aria-label="Close">
        <Icon name="x" size={18} />
      </button>
    </div>
    <label class="mt-5 block text-xs font-medium text-ink-dim" for="group-name">Group name</label>
    <input
      id="group-name"
      class="mt-1.5 w-full rounded-xl border border-line bg-surface-0 px-3.5 py-2.5 transition outline-none placeholder:text-ink-faint focus:border-ink"
      maxlength="48"
      placeholder="Weekend plans"
      bind:value={name}
    />
    <div class="mt-4 flex items-center justify-between text-xs">
      <span class="font-medium text-ink-dim">Members</span>
      <span class={selected.length >= 2 && selected.length <= 4 ? "font-semibold text-hue-green" : "text-ink-faint"}>
        {selected.length} of 2–4 selected
      </span>
    </div>
    <ul class="mt-2 min-h-0 flex-1 divide-y divide-line overflow-y-auto rounded-2xl border border-line">
      {#each candidates as entry (entry.peer.id)}
        {@const checked = selected.includes(entry.profile!.profileId)}
        <li>
          <label class="flex items-center gap-3 px-3 py-2.5 transition hover:bg-surface-2">
            <Avatar avatar={entry.profile!.avatar} nick={entry.profile!.nick} seed={entry.profile!.profileId} px={38} />
            <span class="min-w-0 flex-1 truncate font-medium">{entry.profile!.nick}</span>
            <input
              type="checkbox"
              class="size-5"
              {checked}
              onchange={() => toggle(entry.profile!.profileId)}
            />
          </label>
        </li>
      {:else}
        <li class="px-4 py-8 text-center text-sm text-ink-dim">
          You need at least two other people online in this room.
        </li>
      {/each}
    </ul>
    {#if error}<p class="mt-2 text-xs text-hue-rose">{error}</p>{/if}
    <div class="mt-5 grid grid-cols-2 gap-2">
      <button class="rounded-xl bg-surface-2 px-4 py-2.5 text-sm font-medium transition hover:bg-surface-3" onclick={oncancel}>Cancel</button>
      <button
        class="rounded-xl bg-solid-violet px-4 py-2.5 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-40"
        disabled={selected.length < 2 || selected.length > 4}
        onclick={submit}
      >
        Create group
      </button>
    </div>
  </div>
</div>
