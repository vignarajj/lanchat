<script lang="ts">
  import type { PeerInfo } from "@protocol";
  import type { RemotePeer } from "./messaging.ts";
  import Avatar from "./Avatar.svelte";
  import { modalFocus } from "./focus.ts";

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
</script>

<div class="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" role="presentation">
  <div class="w-full max-w-md rounded-card bg-surface-1 p-5 shadow-xl" use:modalFocus role="dialog" aria-modal="true" aria-labelledby="group-create-title">
    <h2 id="group-create-title" class="text-lg font-semibold">New group</h2>
    <p class="mt-1 text-xs text-ink-dim">
      Choose 2–4 online room peers. You are the host and relay; leaving ends the group.
    </p>
    <label class="mt-4 block text-xs text-ink-dim" for="group-name">Group name</label>
    <input
      id="group-name"
      class="mt-1 w-full rounded-lg bg-surface-2 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-accent"
      maxlength="48"
      placeholder="Weekend plans"
      bind:value={name}
    />
    <ul class="mt-4 max-h-64 space-y-2 overflow-y-auto">
      {#each candidates as entry (entry.peer.id)}
        <li>
          <label class="flex cursor-pointer items-center gap-3 rounded-xl bg-surface-2 px-3 py-2">
            <input
              type="checkbox"
              checked={selected.includes(entry.profile!.profileId)}
              onchange={() => toggle(entry.profile!.profileId)}
            />
            <Avatar avatar={entry.profile!.avatar} nick={entry.profile!.nick} px={36} />
            <span class="min-w-0 flex-1 truncate">{entry.profile!.nick}</span>
          </label>
        </li>
      {:else}
        <li class="rounded-xl bg-surface-2 px-4 py-6 text-center text-sm text-ink-dim">
          Need at least two other online peers with an open channel.
        </li>
      {/each}
    </ul>
    <p class="mt-2 text-xs text-ink-dim">{selected.length} selected · 2–4 required</p>
    {#if error}<p class="mt-2 text-xs text-bad">{error}</p>{/if}
    <div class="mt-4 flex justify-end gap-2">
      <button class="rounded-lg bg-surface-2 px-4 py-2 text-sm hover:bg-line" onclick={oncancel}>Cancel</button>
      <button
        class="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-ink disabled:opacity-40"
        disabled={selected.length < 2 || selected.length > 4}
        onclick={submit}
      >
        Create group
      </button>
    </div>
  </div>
</div>