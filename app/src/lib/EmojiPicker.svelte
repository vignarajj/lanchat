<script lang="ts">
  // Emoji and sticker picker that docks under the composer, so the chat moves
  // up instead of being covered. Emoji are typed into the message; a sticker
  // is sent at once. Custom stickers are made from a photo on this device and
  // kept in this browser.
  //
  // Emoji tab: search, a frequently-used row, a strip that jumps between
  // categories and follows the scroll, and skin tones (press and hold, right
  // click, or the Menu key on an emoji that has them).
  import { onMount } from "svelte";
  import { slide } from "svelte/transition";
  import type { CustomSticker } from "./storage.ts";
  import type { Sticker } from "./wire.ts";
  import {
    EMOJI_CATEGORIES,
    SKIN_TONES,
    emojiKey,
    emojiName,
    loadFrequentEmoji,
    loadTones,
    rememberEmoji,
    rememberTone,
    searchEmoji,
    supportsTone,
    toneOf,
    withTone,
    type EmojiEntry,
  } from "./emoji.ts";
  import { MAX_CUSTOM_STICKERS, STICKER_PACKS, customSticker } from "./stickers.ts";
  import { NOTE_COLORS, NOTE_TEXT_MAX, makeNoteData } from "./note-sticker.ts";
  import { randomId } from "./profile.ts";
  import StickerView from "./StickerView.svelte";
  import Icon from "./Icon.svelte";

  let {
    emojiOnly = false,
    stickers = [],
    onemoji,
    onsticker = () => {},
    onaddsticker = async () => {},
    ondeletesticker = () => {},
    onclose,
  }: {
    /** Choosing a single emoji (the profile picture): no sticker tab. */
    emojiOnly?: boolean;
    stickers?: CustomSticker[];
    /** `byKeyboard`: picked without a pointer, so focus should stay in the picker. */
    onemoji: (char: string, byKeyboard?: boolean) => void;
    onsticker?: (sticker: Sticker) => void;
    onaddsticker?: (file: File) => Promise<void>;
    ondeletesticker?: (id: string) => void;
    onclose: () => void;
  } = $props();

  type Tab = "emoji" | "stickers";
  let tab = $state<Tab>("emoji");
  let query = $state("");
  const frequent = loadFrequentEmoji();
  let tones = $state<Record<string, string>>(loadTones());
  let pack = $state<string>("faces");
  let editing = $state(false);
  let adding = $state(false);
  let addError = $state("");
  let fileInput = $state<HTMLInputElement | null>(null);
  let panel = $state<HTMLDivElement | null>(null);
  let writing = $state(false);
  let noteText = $state("");
  let noteFill = $state<string>(NOTE_COLORS[0].fill);
  let noteError = $state("");

  /** Open the note box and put the cursor in it. */
  const focusNote = (input: HTMLInputElement): void => input.focus({ preventScroll: true });

  function sendNote(event: SubmitEvent): void {
    event.preventDefault();
    if (noteText.trim() === "") return;
    try {
      onsticker(customSticker(randomId(), makeNoteData(noteText, noteFill)));
      noteText = "";
    } catch (error) {
      noteError = error instanceof Error ? error.message : String(error);
    }
  }

  /** What the picker shows for an emoji: in the tone this person chose for it. */
  function shown(entry: EmojiEntry): EmojiEntry {
    const char = withTone(entry.char, tones[emojiKey(entry.char)] ?? null);
    return char === entry.char ? entry : { ...entry, char, name: emojiName(char) };
  }

  const results = $derived(searchEmoji(query).map(shown));
  const frequentEntries = frequent.map((char): EmojiEntry => ({ char, name: emojiName(char) }));
  const shownCategories = $derived(
    EMOJI_CATEGORIES.map((category) => ({ ...category, emoji: category.emoji.map(shown) })),
  );
  const currentPack = $derived(STICKER_PACKS.find((p) => p.id === pack));

  // The strip under the search box: one button per section.
  const GLYPHS: Record<string, string> = {
    frequent: "🕒", smileys: "😀", people: "👋", nature: "🐻", food: "🍔",
    activities: "⚽", travel: "🚗", objects: "💡", symbols: "❤️",
  };
  const sections = [
    ...(frequentEntries.length > 0 ? [{ id: "frequent", name: "Frequently used" }] : []),
    ...EMOJI_CATEGORIES.map((c) => ({ id: c.id, name: c.name })),
  ];
  let current = $state(sections[0]?.id ?? "");
  const currentIndex = $derived(Math.max(0, sections.findIndex((s) => s.id === current)));

  let scroller = $state<HTMLDivElement | null>(null);
  let spyPausedUntil = 0;

  const reducedMotion = (): boolean =>
    typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  function spy(): void {
    if (!scroller || Date.now() < spyPausedUntil) return;
    const top = scroller.scrollTop + 6;
    let found = sections[0]?.id ?? "";
    for (const el of scroller.querySelectorAll<HTMLElement>("[data-section]")) {
      if (el.offsetTop <= top) found = el.dataset.section ?? found;
    }
    // At the very end the last section may be too short to reach the top.
    if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) found = sections.at(-1)?.id ?? found;
    current = found;
  }

  function jump(id: string): void {
    const el = scroller?.querySelector<HTMLElement>(`[data-section="${id}"]`);
    if (!scroller || !el) return;
    current = id;
    spyPausedUntil = Date.now() + 450; // let the smooth scroll finish without the strip flickering
    scroller.scrollTo({ top: el.offsetTop, behavior: reducedMotion() ? "auto" : "smooth" });
  }

  // Back from a search: the list starts at the top again.
  $effect(() => {
    if (query.trim() === "") current = sections[0]?.id ?? "";
  });

  onMount(() => {
    // Keep the phone's keyboard closed until the person taps the search box.
    if (typeof matchMedia === "undefined" || matchMedia("(pointer: fine)").matches) {
      panel?.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true });
    }
  });

  function pickEmoji(entry: EmojiEntry, byKeyboard = false): void {
    rememberEmoji(entry.char); // the frequent row updates the next time the picker opens, not under a tapping finger
    onemoji(entry.char, byKeyboard);
  }

  // Skin tones: press and hold (touch or mouse), right click, or the Menu
  // key opens a row of tones above the emoji. A press that opened the row
  // must not also type the emoji.
  const HOLD_MS = 420;
  const TONE_MENU_WIDTH = 6 * 40 + 5 * 2 + 2 * 4 + 2; // buttons, gaps, padding, border
  let toneMenu = $state<{ entry: EmojiEntry; left: number; top: number } | null>(null);
  let toneOrigin: HTMLElement | null = null;
  let toneEl = $state<HTMLDivElement | null>(null);
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let held = false;

  const toneOptions = $derived(
    toneMenu
      ? [
          { modifier: null as string | null, label: "default skin tone", char: withTone(toneMenu.entry.char, null) },
          ...SKIN_TONES.map((t) => ({ modifier: t.modifier as string | null, label: t.name, char: withTone(toneMenu!.entry.char, t.modifier) })),
        ]
      : [],
  );

  function openTones(entry: EmojiEntry, origin: HTMLElement): void {
    clearTimeout(holdTimer);
    if (!supportsTone(entry.char)) return;
    held = true;
    toneOrigin = origin;
    const rect = origin.getBoundingClientRect();
    const left = Math.min(Math.max(8, rect.left + rect.width / 2 - TONE_MENU_WIDTH / 2), window.innerWidth - TONE_MENU_WIDTH - 8);
    const above = rect.top - 52;
    toneMenu = { entry, left, top: above >= 8 ? above : rect.bottom + 6 };
    queueMicrotask(() => {
      // Use the real width, in case fonts or zoom made the row wider than planned.
      if (toneEl && toneMenu) {
        const width = toneEl.getBoundingClientRect().width;
        const fitted = Math.min(Math.max(8, toneMenu.left), window.innerWidth - width - 8);
        if (fitted !== toneMenu.left) toneMenu = { ...toneMenu, left: fitted };
      }
      const chosen = toneEl?.querySelector<HTMLElement>("[aria-pressed=true]") ?? toneEl?.querySelector<HTMLElement>("button");
      chosen?.focus({ preventScroll: true });
    });
  }

  function closeTones(restoreFocus = false): void {
    toneMenu = null;
    held = false;
    if (restoreFocus) toneOrigin?.focus({ preventScroll: true });
  }

  function chooseTone(modifier: string | null, byKeyboard: boolean): void {
    if (!toneMenu) return;
    const entry = toneMenu.entry;
    tones = rememberTone(entry.char, modifier);
    const char = withTone(entry.char, modifier);
    closeTones(true);
    pickEmoji({ char, name: emojiName(char) }, byKeyboard);
  }

  function pressStart(event: PointerEvent, entry: EmojiEntry): void {
    held = false;
    clearTimeout(holdTimer);
    if (event.button !== 0 || !supportsTone(entry.char)) return;
    const origin = event.currentTarget as HTMLElement;
    holdTimer = setTimeout(() => openTones(entry, origin), HOLD_MS);
  }

  function pressEnd(): void {
    clearTimeout(holdTimer);
  }

  function menuKey(event: MouseEvent, entry: EmojiEntry): void {
    if (!supportsTone(entry.char)) return;
    event.preventDefault();
    openTones(entry, event.currentTarget as HTMLElement);
  }

  function emojiClick(entry: EmojiEntry, byKeyboard: boolean): void {
    if (held) {
      held = false;
      return;
    }
    pickEmoji(entry, byKeyboard);
  }

  function outsideTones(event: PointerEvent): void {
    if (toneMenu && !toneEl?.contains(event.target as Node)) closeTones();
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (toneMenu) closeTones(true);
      else onclose();
    }
  }

  const slideMs = (): number => (reducedMotion() ? 0 : 170);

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

<svelte:window onpointerdown={outsideTones} />

{#snippet emojiGrid(entries: EmojiEntry[])}
  <div class="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-0.5">
    <!-- Unkeyed: choosing a tone changes the character in place, so the button keeps focus. -->
    {#each entries as entry}
      <button
        type="button"
        class="grid aspect-square place-items-center rounded-lg text-2xl leading-none transition-[transform,background-color] duration-100 select-none [-webkit-touch-callout:none] hover:bg-surface-2 focus-visible:bg-surface-2 active:scale-90 active:bg-surface-3"
        title={entry.name}
        aria-label={entry.name}
        aria-describedby={supportsTone(entry.char) ? "emoji-tone-hint" : undefined}
        onpointerdown={(event) => pressStart(event, entry)}
        onpointerup={pressEnd}
        onpointerleave={pressEnd}
        onpointercancel={pressEnd}
        oncontextmenu={(event) => menuKey(event, entry)}
        onclick={(event) => emojiClick(entry, event.detail === 0)}
      >
        {entry.char}
      </button>
    {/each}
  </div>
{/snippet}

<p id="emoji-tone-hint" class="sr-only">Press and hold, or press the Menu key, to choose a skin tone.</p>

<!-- About 42dvh, or a larger share of what is left above a keyboard, so search results still show. -->
<div
  bind:this={panel}
  transition:slide|global={{ duration: slideMs() }}
  class="mt-2 flex h-[min(20rem,calc(var(--visible-height,76dvh)*0.55))] shrink-0 flex-col overflow-hidden rounded-card border border-line bg-surface-1"
  role="dialog"
  aria-label={emojiOnly ? "Choose an emoji" : "Emoji and stickers"}
  tabindex="-1"
  onkeydown={keydown}
>
  <div class="flex items-center gap-1 border-b border-line p-1.5" role={emojiOnly ? undefined : "tablist"} aria-label={emojiOnly ? undefined : "Picker"}>
    {#if emojiOnly}
      <span class="flex-1 px-2 text-sm font-semibold">Choose an emoji</span>
    {:else}
      {#each [{ id: "emoji", label: "Emoji", icon: "smile" }, { id: "stickers", label: "Stickers", icon: "sparkles" }] as item (item.id)}
        <button
          type="button"
          role="tab"
          aria-selected={tab === item.id}
          class="flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition active:scale-95 {tab === item.id
            ? 'bg-surface-3 text-ink'
            : 'text-ink-dim hover:text-ink'}"
          onclick={() => (tab = item.id as Tab)}
        >
          <Icon name={item.icon as "smile" | "sparkles"} size={16} /> {item.label}
        </button>
      {/each}
    {/if}
    <button
      type="button"
      class="grid size-8 shrink-0 place-items-center rounded-lg text-ink-dim transition hover:bg-surface-2 hover:text-ink active:scale-90"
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
        class="field min-h-9 py-1.5 text-sm"
        placeholder="Search emoji"
        bind:value={query}
        autocomplete="off"
        spellcheck="false"
      />
    </div>
    {#if !query.trim()}
      <div class="relative mx-2 mb-1 flex border-b border-line" role="group" aria-label="Jump to a category">
        {#each sections as section (section.id)}
          <button
            type="button"
            class="flex-1 py-1 text-lg leading-none opacity-55 transition-[opacity,transform] hover:opacity-100 focus-visible:opacity-100 active:scale-90 aria-[current=true]:opacity-100"
            title={section.name}
            aria-label={section.name}
            aria-current={current === section.id ? "true" : undefined}
            onclick={() => jump(section.id)}
          >
            {GLYPHS[section.id]}
          </button>
        {/each}
        <span
          class="pointer-events-none absolute -bottom-px left-0 h-0.5 rounded-full bg-ink transition-transform duration-200 ease-out"
          style="width: {100 / sections.length}%; transform: translateX({currentIndex * 100}%)"
        ></span>
      </div>
    {/if}
    <div bind:this={scroller} onscroll={spy} class="relative min-h-0 flex-1 overflow-y-auto px-2 pb-2" role="tabpanel" aria-label="Emoji">
      {#if query.trim()}
        {#if results.length > 0}
          {@render emojiGrid(results)}
        {:else}
          <p class="px-2 py-6 text-center text-sm text-ink-dim">No emoji match “{query.trim()}”.</p>
        {/if}
      {:else}
        {#if frequentEntries.length > 0}
          <section data-section="frequent">
            <h3 class="sticky top-0 z-10 bg-surface-1 px-1 py-1 text-xs font-semibold text-ink-dim">Frequently used</h3>
            {@render emojiGrid(frequentEntries)}
          </section>
        {/if}
        {#each shownCategories as category (category.id)}
          <section data-section={category.id}>
            <h3 class="sticky top-0 z-10 bg-surface-1 px-1 py-1 text-xs font-semibold text-ink-dim">{category.name}</h3>
            {@render emojiGrid(category.emoji)}
          </section>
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
        {#if currentPack.id === "notes" && writing}
          <form class="mb-2 space-y-2 rounded-xl border border-line p-2" onsubmit={sendNote}>
            <div class="flex gap-2">
              <input
                class="field min-h-9 min-w-0 flex-1 text-sm"
                aria-label="Your note"
                placeholder="Write your own note"
                maxlength={NOTE_TEXT_MAX}
                autocomplete="off"
                bind:value={noteText}
                use:focusNote
                oninput={() => (noteError = "")}
              />
              <button type="submit" class="btn btn-primary btn-sm" disabled={noteText.trim() === ""}>Send</button>
            </div>
            <div class="flex gap-1.5" role="group" aria-label="Note colour">
              {#each NOTE_COLORS as color (color.fill)}
                <button
                  type="button"
                  class="size-7 rounded-full border-2 transition {noteFill === color.fill ? 'border-ink' : 'border-transparent'}"
                  style="background: {color.fill}"
                  aria-label={color.name}
                  aria-pressed={noteFill === color.fill}
                  onclick={() => (noteFill = color.fill)}
                ></button>
              {/each}
            </div>
            {#if noteError}
              <p class="text-xs text-bad" role="alert">{noteError}</p>
            {/if}
          </form>
        {/if}
        <div class="grid grid-cols-4 gap-1.5">
          {#if currentPack.id === "notes"}
            <button
              type="button"
              class="grid aspect-square place-content-center justify-items-center gap-1 rounded-xl border border-dashed border-line text-xs text-ink-dim transition hover:border-ink-faint hover:text-ink"
              aria-label="Write your own note"
              aria-expanded={writing}
              onclick={() => (writing = !writing)}
            >
              <Icon name="edit" size={20} />
              Write
            </button>
          {/if}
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
                  class="absolute -top-1 -right-1 grid size-6 place-items-center rounded-full bg-solid-bad text-white shadow"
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
          <p class="mt-2 flex items-start gap-1.5 text-xs text-bad" role="alert"><Icon name="alert" size={14} /> {addError}</p>
        {/if}
      {/if}
    </div>
  {/if}

  {#if toneMenu}
    <div
      bind:this={toneEl}
      role="group"
      aria-label="Skin tone for {toneMenu.entry.name}"
      class="floating fixed z-50 flex animate-pop gap-0.5 p-1"
      style="left: {toneMenu.left}px; top: {toneMenu.top}px"
    >
      {#each toneOptions as option (option.label)}
        {@const chosen = (toneOf(toneMenu.entry.char) ?? null) === option.modifier}
        <button
          type="button"
          class="grid size-10 place-items-center rounded-xl text-2xl leading-none transition hover:bg-surface-2 focus-visible:bg-surface-2 active:scale-90 {chosen ? 'bg-surface-3' : ''}"
          title={option.label}
          aria-label={option.label}
          aria-pressed={chosen}
          onclick={(event) => chooseTone(option.modifier, event.detail === 0)}
        >
          {option.char}
        </button>
      {/each}
    </div>
  {/if}
</div>
