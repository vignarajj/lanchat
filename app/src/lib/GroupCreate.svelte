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
  let query = $state("");

  const everyone = $derived(
    peers
      .filter((p) => p.id !== selfId)
      .map((p) => ({ peer: p, profile: profiles[p.id] }))
      .filter((entry) => entry.profile !== undefined),
  );
  // A long list gets a search box; a short one does not need it.
  const candidates = $derived(
    query.trim() === ""
      ? everyone
      : everyone.filter((entry) => entry.profile!.nick.toLowerCase().includes(query.trim().toLowerCase())),
  );
  const allShownPicked = $derived(candidates.length > 0 && candidates.every((entry) => selected.includes(entry.profile!.profileId)));

  function toggleAll(): void {
    const shown = candidates.map((entry) => entry.profile!.profileId);
    selected = allShownPicked
      ? selected.filter((id) => !shown.includes(id))
      : [...new Set([...selected, ...shown])];
  }

  function toggle(profileId: string): void {
    selected = selected.includes(profileId)
      ? selected.filter((id) => id !== profileId)
      : [...selected, profileId];
  }

  async function submit(): Promise<void> {
    error = "";
    if (selected.length < 1) {
      error = "Choose at least one person.";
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

<div class="scrim grid animate-fade place-items-end sm:place-items-center sm:p-4" role="presentation">
  <div
    class="dialog flex max-h-[90dvh] w-full animate-rise flex-col rounded-b-none p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:max-w-md sm:rounded-card sm:p-6"
    use:modalFocus
    role="dialog"
    aria-modal="true"
    aria-labelledby="group-create-title"
  >
    <div class="flex items-start gap-3">
      <span class="chip size-11"><Icon name="groups" size={22} /></span>
      <div class="min-w-0 flex-1">
        <h2 id="group-create-title" class="text-lg font-semibold tracking-tight">New group</h2>
        <p class="text-xs text-ink-dim">Pick from the people who are online now. The group carries on whoever is away.</p>
      </div>
      <button class="icon-btn size-8" onclick={oncancel} aria-label="Close">
        <Icon name="x" size={18} />
      </button>
    </div>
    <label class="mt-5 block text-xs font-medium text-ink-dim" for="group-name">Group name</label>
    <input
      id="group-name"
      class="field mt-1.5"
      maxlength="48"
      placeholder="Weekend plans"
      bind:value={name}
    />
    <div class="mt-4 flex items-center justify-between text-xs">
      <span class="font-medium text-ink-dim">Members</span>
      <span class={selected.length >= 1 ? "font-semibold text-good" : "text-ink-faint"}>
        {selected.length} selected
      </span>
    </div>
    {#if everyone.length > 6}
      <div class="mt-2 flex items-center gap-2">
        <input
          class="field min-w-0 flex-1"
          type="search"
          placeholder="Find someone"
          aria-label="Find someone"
          bind:value={query}
        />
        <button class="btn btn-secondary btn-sm shrink-0" type="button" onclick={toggleAll}>
          {allShownPicked ? "Clear" : "Select all"}
        </button>
      </div>
    {/if}
    <ul class="card mt-2 min-h-0 flex-1 divide-y divide-line overflow-y-auto">
      {#each candidates as entry (entry.peer.id)}
        {@const checked = selected.includes(entry.profile!.profileId)}
        <li>
          <label class="flex items-center gap-3 px-3 py-2.5 transition hover:bg-surface-2">
            <Avatar avatar={entry.profile!.avatar} nick={entry.profile!.nick} px={38} />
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
          {everyone.length === 0 ? "You need at least one other person online in this room." : "Nobody matches that."}
        </li>
      {/each}
    </ul>
    {#if error}<p class="mt-2 text-xs text-bad">{error}</p>{/if}
    <div class="mt-5 grid grid-cols-2 gap-2">
      <button class="btn btn-secondary" onclick={oncancel}>Cancel</button>
      <button
        class="btn btn-primary"
        disabled={selected.length < 1}
        onclick={submit}
      >
        Create group
      </button>
    </div>
  </div>
</div>
