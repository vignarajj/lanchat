<script lang="ts">
  // Emoji and sticker picker that opens above the composer. Emoji are typed
  // into the message; a sticker is sent at once. Custom stickers are made
  // from a photo on this device and kept in this browser.
  import { onMount } from "svelte";
  import type { CustomSticker } from "./storage.ts";
  import type { Sticker } from "./wire.ts";
  import { EMOJI_CATEGORIES, loadRecentEmoji, rememberEmoji, searchEmoji, type EmojiEntry } from "./emoji.ts";
  import { MAX_CUSTOM_STICKERS, STICKER_PACKS, customSticker } from "./stickers.ts";
  import StickerView from "./StickerView.svelte";
  import Icon from "./Icon.svelte";

  let {
    stickers,
    onemoji,
    onsticker,
    onaddsticker,
    ondeletesticker,
    onclose,
  }: {
    stickers: CustomSticker[];
    onemoji: (char: string) => void;
    onsticker: (sticker: Sticker) => void;
    onaddsticker: (file: File) => Promise<void>;
    ondeletesticker: (id: string) => void;
    onclose: () => void;
  } = $props();

  type Tab = "emoji" | "stickers";
  let tab = $state<Tab>("emoji");
  let query = $state("");
  let recent = $state<string[]>(loadRecentEmoji());
  let pack = $state<string>("faces");
  let editing = $state(false);
  let adding = $state(false);
  let addError = $state("");
  let fileInput = $state<HTMLInputElement | null>(null);
  let panel = $state<HTMLDivElement | null>(null);

  const results = $derived(searchEmoji(query));
  const recentEntries = $derived(
    recent
      .map((char) => EMOJI_CATEGORIES.flatMap((c) => c.emoji).find((e) => e.char === char))
      .filter((e): e is EmojiEntry => e !== undefined),
  );
  const currentPack = $derived(STICKER_PACKS.find((p) => p.id === pack));

  onMount(() => {
    panel?.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true });
  });

  function pickEmoji(entry: EmojiEntry): void {
    recent = rememberEmoji(entry.char);
    onemoji(entry.char);
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onclose();
    }
  }

  async function picked(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    adding = true;
    addError = "";
    try {
      await onaddsticker(file);
    } catch (error) {
      addError = error instanceof Error ? error.message : String(error);
    } finally {
      adding = false;
    }
  }
</script>

{#snippet emojiGrid(entries: EmojiEntry[])}
  <div class="grid grid-cols-8 gap-0.5">
    {#each entries as entry (entry.char)}
      <button
        type="button"
        class="grid aspect-square place-items-center rounded-lg text-2xl leading-none transition hover:bg-surface-2 focus-visible:bg-surface-2"
        title={entry.name}
        aria-label={entry.name}
        onclick={() => pickEmoji(entry)}
      >
        {entry.char}
      </button>
    {/each}
  </div>
{/snippet}

<!-- Click outside closes. -->
<div class="fixed inset-0 z-30" aria-hidden="true" onclick={onclose}></div>
<div
  bind:this={panel}
  class="absolute right-0 bottom-full left-0 z-40 mb-2 flex h-[min(22rem,60dvh)] flex-col overflow-hidden rounded-card border border-line bg-surface-1 shadow-2xl shadow-black/20 sm:right-auto sm:w-[22rem]"
  role="dialog"
  aria-label="Emoji and stickers"
  tabindex="-1"
  onkeydown={keydown}
>
  <div class="flex items-center gap-1 border-b border-line p-1.5" role="tablist" aria-label="Picker">
    {#each [{ id: "emoji", label: "Emoji", icon: "smile" }, { id: "stickers", label: "Stickers", icon: "sparkles" }] as item (item.id)}
      <button
        type="button"
        role="tab"
        aria-selected={tab === item.id}
        class="flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition {tab === item.id
          ? 'bg-surface-3 text-ink'
          : 'text-ink-dim hover:text-ink'}"
        onclick={() => (tab = item.id as Tab)}
      >
        <Icon name={item.icon as "smile" | "sparkles"} size={16} /> {item.label}
      </button>
    {/each}
    <button
      type="button"
      class="grid size-8 shrink-0 place-items-center rounded-lg text-ink-dim hover:bg-surface-2 hover:text-ink"
      aria-label="Close picker"
      onclick={onclose}
    >
      <Icon name="x" size={16} />
    </button>
  </div>

  {#if tab === "emoji"}
    <div class="p-2 pb-1">
      <label class="sr-only" for="emoji-search">Search emoji</label>
      <input
        id="emoji-search"
        data-autofocus
        class="w-full rounded-xl border border-line bg-surface-0 px-3 py-1.5 text-sm outline-none placeholder:text-ink-faint focus:border-ink-faint"
        placeholder="Search emoji"
        bind:value={query}
        autocomplete="off"
        spellcheck="false"
      />
    </div>
    <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-2" role="tabpanel" aria-label="Emoji">
      {#if query.trim()}
        {#if results.length > 0}
          {@render emojiGrid(results)}
        {:else}
          <p class="px-2 py-6 text-center text-sm text-ink-dim">No emoji match “{query.trim()}”.</p>
        {/if}
      {:else}
        {#if recentEntries.length > 0}
          <h3 class="sticky top-0 z-10 bg-surface-1 px-1 py-1 text-[11px] font-semibold tracking-wider text-ink-faint uppercase">Recent</h3>
          {@render emojiGrid(recentEntries)}
        {/if}
        {#each EMOJI_CATEGORIES as category (category.id)}
          <h3 class="sticky top-0 z-10 bg-surface-1 px-1 py-1 text-[11px] font-semibold tracking-wider text-ink-faint uppercase">{category.name}</h3>
          {@render emojiGrid(category.emoji)}
        {/each}
      {/if}
    </div>
  {:else}
    <div class="flex gap-1 overflow-x-auto border-b border-line px-2 py-1.5" role="tablist" aria-label="Sticker packs">
      {#each STICKER_PACKS as item (item.id)}
        <button
          type="button"
          role="tab"
          aria-selected={pack === item.id}
          data-autofocus={pack === item.id ? "" : undefined}
          class="shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition {pack === item.id ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-ink-dim hover:text-ink'}"
          onclick={() => (pack = item.id)}
        >
          {item.name}
        </button>
      {/each}
      <button
        type="button"
        role="tab"
        aria-selected={pack === "mine"}
        class="shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition {pack === 'mine' ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-ink-dim hover:text-ink'}"
        onclick={() => (pack = "mine")}
      >
        Mine{stickers.length > 0 ? ` (${stickers.length})` : ""}
      </button>
    </div>
    <div class="min-h-0 flex-1 overflow-y-auto p-2" role="tabpanel" aria-label="Stickers">
      {#if currentPack}
        <div class="grid grid-cols-4 gap-1.5">
          {#each currentPack.stickers as item (item.id)}
            <button
              type="button"
              class="aspect-square rounded-xl p-1 transition hover:bg-surface-2 focus-visible:bg-surface-2"
              title={item.name}
              aria-label={`Send sticker: ${item.name}`}
              onclick={() => onsticker({ pack: currentPack.id, id: item.id })}
            >
              <span class="pointer-events-none block size-full [&>svg]:size-full">
                {@html item.svg}
              </span>
            </button>
          {/each}
        </div>
      {:else}
        <input bind:this={fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" class="hidden" onchange={picked} />
        <div class="mb-2 flex items-center justify-between gap-2">
          <p class="text-xs text-ink-dim">Made from your photos. They stay in this browser.</p>
          {#if stickers.length > 0}
            <button
              type="button"
              class="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-ink-dim hover:bg-surface-2 hover:text-ink"
              aria-pressed={editing}
              onclick={() => (editing = !editing)}
            >
              {editing ? "Done" : "Edit"}
            </button>
          {/if}
        </div>
        <div class="grid grid-cols-4 gap-1.5">
          <button
            type="button"
            class="grid aspect-square place-items-center rounded-xl border border-dashed border-line text-ink-dim transition hover:border-ink-faint hover:text-ink disabled:opacity-40"
            aria-label="Make a sticker from a photo"
            title={stickers.length >= MAX_CUSTOM_STICKERS ? `You can keep ${MAX_CUSTOM_STICKERS} stickers` : "Make a sticker from a photo"}
            disabled={adding || stickers.length >= MAX_CUSTOM_STICKERS}
            onclick={() => fileInput?.click()}
          >
            {#if adding}
              <Icon name="retry" size={20} class="animate-spin [animation-duration:1.2s]" />
            {:else}
              <Icon name="plus" size={22} />
            {/if}
          </button>
          {#each stickers as item (item.id)}
            <div class="relative">
              <button
                type="button"
                class="block aspect-square w-full rounded-xl p-1 transition hover:bg-surface-2 focus-visible:bg-surface-2 disabled:opacity-60"
                aria-label="Send your sticker"
                disabled={editing}
                onclick={() => onsticker(customSticker(item.id, item.data))}
              >
                <img src={item.data} alt="" class="size-full rounded-lg object-cover" draggable="false" />
              </button>
              {#if editing}
                <button
                  type="button"
                  class="absolute -top-1 -right-1 grid size-6 place-items-center rounded-full bg-solid-rose text-white shadow"
                  aria-label="Delete this sticker"
                  onclick={() => ondeletesticker(item.id)}
                >
                  <Icon name="x" size={13} stroke={2.4} />
                </button>
              {/if}
            </div>
          {/each}
        </div>
        {#if addError}
          <p class="mt-2 flex items-start gap-1.5 text-xs text-hue-rose" role="alert"><Icon name="alert" size={14} /> {addError}</p>
        {/if}
      {/if}
    </div>
  {/if}
</div>
