<script lang="ts">
  import type { GroupRecord } from "./storage.ts";
  import Avatar from "./Avatar.svelte";
  import { groupPhotoFromFile } from "./avatar.ts";
  import { untrack } from "svelte";
  import { modalFocus } from "./focus.ts";
  import Icon from "./Icon.svelte";
  import { GROUP_ABOUT_MAX } from "./wire.ts";

  let { group, selfProfileId, onsave, onclose }: {
    group: GroupRecord;
    selfProfileId: string;
    onsave: (patch: { name: string; photo: string; about: string }) => Promise<void>;
    onclose: () => void;
  } = $props();

  // The form starts from the group as it is when opened; later changes by others do not overwrite typing.
  let name = $state(untrack(() => group.name));
  let photo = $state(untrack(() => group.photo ?? ""));
  let about = $state(untrack(() => group.about ?? ""));
  let error = $state("");
  let busy = $state(false);
  let picker = $state<HTMLInputElement | undefined>();
  let query = $state("");

  const dirty = $derived(name.trim() !== group.name || photo !== (group.photo ?? "") || about.trim() !== (group.about ?? ""));
  const current = $derived(group.members.filter((m) => !m.left));
  const shown = $derived(
    query.trim() === "" ? current : current.filter((m) => m.nick.toLowerCase().includes(query.trim().toLowerCase())),
  );
  const editable = $derived(group.state === "active");

  async function choose(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    error = "";
    try {
      photo = await groupPhotoFromFile(file);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  async function save(): Promise<void> {
    error = "";
    if (name.trim().length === 0) {
      error = "Give the group a name.";
      return;
    }
    busy = true;
    try {
      await onsave({ name, photo, about });
      onclose();
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Escape") onclose();
  }
</script>

<svelte:window onkeydown={keydown} />

<div class="scrim grid animate-fade place-items-end sm:place-items-center sm:p-4" role="presentation">
  <div
    class="dialog flex max-h-[90dvh] w-full animate-rise flex-col rounded-b-none p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:max-w-md sm:rounded-card sm:p-6"
    use:modalFocus
    role="dialog"
    aria-modal="true"
    aria-labelledby="group-info-title"
  >
    <div class="flex items-start gap-3">
      <h2 id="group-info-title" class="min-w-0 flex-1 text-lg font-semibold tracking-tight">Group info</h2>
      <button class="icon-btn size-8" onclick={onclose} aria-label="Close">
        <Icon name="x" size={18} />
      </button>
    </div>

    <div class="mt-4 flex items-center gap-4">
      <Avatar avatar={photo} nick={name} icon={photo ? undefined : "groups"} px={72} />
      {#if editable}
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-secondary btn-sm" type="button" onclick={() => picker?.click()}>
            {photo ? "Change picture" : "Add a picture"}
          </button>
          {#if photo}
            <button class="btn btn-ghost btn-sm" type="button" onclick={() => (photo = "")}>Remove</button>
          {/if}
          <input bind:this={picker} class="hidden" type="file" accept="image/jpeg,image/png" aria-label="Group picture" onchange={choose} />
        </div>
      {/if}
    </div>

    <label class="mt-4 block text-xs font-medium text-ink-dim" for="group-info-name">Name</label>
    <input id="group-info-name" class="field mt-1.5" maxlength="64" bind:value={name} disabled={!editable} />

    <label class="mt-4 block text-xs font-medium text-ink-dim" for="group-info-about">Description</label>
    <textarea
      id="group-info-about"
      class="field mt-1.5 min-h-20 resize-y"
      maxlength={GROUP_ABOUT_MAX}
      placeholder={editable ? "What is this group for?" : ""}
      bind:value={about}
      disabled={!editable}
    ></textarea>
    {#if editable}
      <p class="mt-1 text-xs text-ink-faint">Anyone in the group can change these. The latest change is kept.</p>
    {/if}

    <div class="mt-4 flex items-center justify-between text-xs">
      <span class="font-medium text-ink-dim">People</span>
      <span class="text-ink-faint">{current.length}</span>
    </div>
    {#if current.length > 8}
      <input class="field mt-2" type="search" placeholder="Find someone" aria-label="Find someone" bind:value={query} />
    {/if}
    <ul class="card mt-2 max-h-56 min-h-0 flex-1 divide-y divide-line overflow-y-auto">
      {#each shown as member (member.profileId)}
        <li class="flex items-center gap-3 px-3 py-2">
          <Avatar avatar={member.avatar} nick={member.nick} px={32} />
          <span class="min-w-0 flex-1 truncate">{member.nick}{member.profileId === selfProfileId ? " (you)" : ""}</span>
          {#if member.profileId === group.hostId}<span class="text-xs text-ink-faint">Started it</span>{/if}
        </li>
      {:else}
        <li class="px-3 py-3 text-sm text-ink-dim">Nobody matches that.</li>
      {/each}
    </ul>

    {#if error}<p class="mt-3 text-sm text-bad" role="alert">{error}</p>{/if}
    <div class="mt-5 flex justify-end gap-2">
      <button class="btn btn-ghost" type="button" onclick={onclose}>{editable ? "Cancel" : "Close"}</button>
      {#if editable}
        <button class="btn btn-primary" type="button" disabled={!dirty || busy} onclick={save}>Save</button>
      {/if}
    </div>
  </div>
</div>
