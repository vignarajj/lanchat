<script lang="ts">
  // The names that have a rejoin PIN, and the reset for someone who has forgotten theirs.
  import { admin } from "./admin.svelte.ts";
  import { adminErrorText } from "./admin-api.ts";
  import Icon from "./Icon.svelte";

  interface AdminPerson {
    name: string;
    browsers: number;
    /** When one of their browsers last joined. */
    seen: number;
  }

  let people = $state<AdminPerson[] | null>(null);
  let filter = $state("");
  let confirm = $state("");
  let error = $state("");
  let done = $state("");
  let busy = $state(false);

  const shown = $derived((people ?? []).filter((person) => person.name.toLowerCase().includes(filter.trim().toLowerCase())));

  async function load(): Promise<void> {
    try {
      people = (await admin.call<{ people: AdminPerson[] }>("/admin/people")).people;
    } catch (failure) {
      error = adminErrorText(failure);
    }
  }

  async function reset(name: string): Promise<void> {
    if (busy) return;
    busy = true;
    error = done = "";
    try {
      await admin.call("/admin/people/reset", { name });
      done = `${name} can now choose a new PIN.`;
      confirm = "";
      await load();
    } catch (failure) {
      error = adminErrorText(failure);
    } finally {
      busy = false;
    }
  }
</script>

<!-- Loaded when opened: the list can be long, and resetting is rare. -->
<details class="border-t border-line pt-4" ontoggle={(event) => { if (event.currentTarget.open) void load(); }}>
  <summary class="flex list-none items-center gap-1.5 text-sm font-semibold [&::-webkit-details-marker]:hidden">
    <Icon name="people" size={16} /> Names and PINs
  </summary>
  <div class="mt-3 space-y-3">
    <p class="text-xs text-ink-dim">
      Reset a name when its owner has forgotten the PIN. The next browser to use the name chooses a new one, so reset it
      only for someone you know is asking.
    </p>
    {#if error}
      <p class="flex items-start gap-2 text-sm text-bad" role="alert"><Icon name="alert" size={18} /> {error}</p>
    {/if}
    {#if done}<p class="text-sm text-ink-dim" role="status">{done}</p>{/if}
    {#if people === null}
      <p class="text-sm text-ink-dim" role="status">Loading names…</p>
    {:else if people.length === 0}
      <p class="rounded-card border border-dashed border-line-strong p-3 text-xs text-ink-dim">Nobody has a PIN yet.</p>
    {:else}
      {#if people.length > 8}
        <input class="field" aria-label="Find a name" placeholder="Find a name" autocomplete="off" bind:value={filter} />
      {/if}
      <ul class="card divide-y divide-line overflow-hidden bg-surface-0" aria-label="Names with a PIN">
        {#each shown as person, i (i)}
          <li class="flex flex-wrap items-center gap-2 px-3 py-2">
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-semibold">{person.name}</span>
              <span class="block text-xs text-ink-dim">{person.browsers} {person.browsers === 1 ? "browser" : "browsers"}</span>
            </span>
            {#if confirm === person.name}
              <button type="button" class="btn btn-ghost btn-sm" onclick={() => (confirm = "")}>Keep</button>
              <button type="button" class="btn btn-danger btn-sm" disabled={busy} onclick={() => reset(person.name)}>Reset PIN</button>
            {:else}
              <button type="button" class="btn btn-danger-quiet btn-sm" aria-label={`Reset ${person.name}`} onclick={() => (confirm = person.name)}>Reset</button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</details>
