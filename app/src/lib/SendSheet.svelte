<script lang="ts">
  // The one way to send several files, or to several people: what is going,
  // who gets it, and a button that says so. Each person still has to accept.
  import { untrack } from "svelte";
  import Avatar from "./Avatar.svelte";
  import { modalFocus } from "./focus.ts";
  import Icon from "./Icon.svelte";
  import { formatBytes } from "./previews.ts";
  import { addFiles, carriesFiles, filesFrom, sendLabel } from "./send-files.ts";

  type Person = { peerId: string; nick: string; avatar: string; online: boolean };

  let { files, selected, people, limit, onsend, oncancel }: {
    files: File[];
    /** Peer ids ticked when the sheet opens. */
    selected: string[];
    people: Person[];
    /** Largest file this device may send. */
    limit: number;
    onsend: (files: File[], peerIds: string[]) => void;
    oncancel: () => void;
  } = $props();

  let chosen = $state.raw(untrack(() => addFiles<File>([], files)));
  let ticked = $state(
    untrack(() => {
      if (selected.length > 0) return selected;
      const online = people.filter((p) => p.online);
      return online.length === 1 ? [online[0]!.peerId] : [];
    }),
  );
  let input = $state<HTMLInputElement | null>(null);

  // Someone may drop out while the sheet is open.
  const targets = $derived(people.filter((p) => p.online && ticked.includes(p.peerId)));
  const total = $derived(chosen.reduce((sum, file) => sum + file.size, 0));
  const tooBig = $derived(chosen.some((file) => file.size > limit));
  const ready = $derived(chosen.length > 0 && targets.length > 0 && !tooBig);

  function toggle(peerId: string): void {
    ticked = ticked.includes(peerId) ? ticked.filter((id) => id !== peerId) : [...ticked, peerId];
  }

  function pick(event: Event): void {
    const target = event.currentTarget as HTMLInputElement;
    chosen = addFiles(chosen, target.files ?? []);
    target.value = "";
  }

  function drop(event: DragEvent): void {
    if (!carriesFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    chosen = addFiles(chosen, filesFrom(event.dataTransfer));
  }
</script>

<svelte:window
  onkeydown={(event) => event.key === "Escape" && oncancel()}
  onpaste={(event) => (chosen = addFiles(chosen, filesFrom(event.clipboardData)))}
/>

<div class="scrim grid animate-fade grid-cols-[minmax(0,1fr)] place-items-end sm:place-items-center sm:p-4" role="presentation">
  <div
    class="dialog flex max-h-[90dvh] w-full animate-rise flex-col rounded-b-none p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:max-w-md sm:rounded-card sm:p-6"
    use:modalFocus
    role="dialog"
    aria-modal="true"
    aria-labelledby="send-title"
    tabindex="-1"
    ondragover={(event) => carriesFiles(event.dataTransfer) && event.preventDefault()}
    ondrop={drop}
  >
    <div class="flex items-center gap-3">
      <h2 id="send-title" class="min-w-0 flex-1 text-lg font-semibold tracking-tight">Send files</h2>
      <button class="icon-btn size-11" onclick={oncancel} aria-label="Close">
        <Icon name="x" size={18} />
      </button>
    </div>

    <div class="mt-2 min-h-0 flex-1 overflow-y-auto">
      {#if chosen.length > 0}
        <ul class="card divide-y divide-line">
          {#each chosen as file, index (index)}
            <li class="flex items-center gap-3 py-1 pr-1 pl-3">
              <Icon name="file" size={18} />
              <span class="min-w-0 flex-1">
                <span class="block text-sm font-medium [overflow-wrap:anywhere]">{file.name}</span>
                <span class="block text-xs tabular-nums {file.size > limit ? 'text-bad' : 'text-ink-dim'}">
                  {formatBytes(file.size)}{file.size > limit ? ` · over the ${formatBytes(limit)} limit` : ""}
                </span>
              </span>
              <button
                class="icon-btn size-11"
                aria-label={`Remove ${file.name}`}
                onclick={() => (chosen = chosen.filter((f) => f !== file))}
              >
                <Icon name="x" size={16} />
              </button>
            </li>
          {/each}
        </ul>
      {/if}
      <input bind:this={input} type="file" multiple class="hidden" onchange={pick} />
      <div class="mt-2 flex items-center justify-between gap-3">
        <button class="btn btn-secondary" onclick={() => input?.click()}>
          <Icon name="paperclip" size={16} /> {chosen.length === 0 ? "Choose files" : "Add files"}
        </button>
        {#if chosen.length > 1}
          <span class="text-xs tabular-nums text-ink-dim">{chosen.length} files · {formatBytes(total)}</span>
        {/if}
      </div>

      <h3 class="mt-5 text-sm font-semibold">Send to</h3>
      <ul class="card mt-2 divide-y divide-line">
        {#each people as person (person.peerId)}
          <li>
            <label class="flex items-center gap-3 px-3 py-2.5 transition hover:bg-surface-2">
              <span class="relative">
                <Avatar avatar={person.avatar} nick={person.nick} px={38} />
                <span class="absolute right-0 bottom-0 size-3 rounded-full ring-2 ring-surface-1 {person.online ? 'bg-good' : 'bg-warn'}"></span>
              </span>
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium">{person.nick}</span>
                {#if !person.online}<span class="block text-xs text-ink-dim">Offline</span>{/if}
              </span>
              <input
                type="checkbox"
                class="size-5"
                checked={person.online && ticked.includes(person.peerId)}
                disabled={!person.online}
                onchange={() => toggle(person.peerId)}
              />
            </label>
          </li>
        {:else}
          <li class="px-4 py-6 text-center text-sm text-ink-dim">
            Nobody else is in the room. Share the room code, then send.
          </li>
        {/each}
      </ul>
    </div>

    <div class="mt-4 flex gap-2">
      <button class="btn btn-secondary" onclick={oncancel}>Cancel</button>
      <button
        class="btn btn-primary min-w-0 flex-1"
        disabled={!ready}
        onclick={() => onsend(chosen, targets.map((p) => p.peerId))}
      >
        <span class="truncate">{sendLabel(chosen.length, targets.map((p) => p.nick))}</span>
      </button>
    </div>
  </div>
</div>
