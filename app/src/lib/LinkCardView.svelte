<script lang="ts">
  // A link preview card, drawn only from the card the sender attached. The
  // picture is an inline data: URL, so showing the card contacts no site.
  // Opening the link is the person's own click, in a new tab with no
  // referrer.
  import type { LinkCard } from "./wire.ts";
  import { cardSite } from "./links.ts";
  import Icon from "./Icon.svelte";

  let { card, compact = false }: { card: LinkCard; compact?: boolean } = $props();

  const site = $derived(cardSite(card));
  const plain = $derived(!card.title && !card.description && !card.image);
</script>

<a
  href={card.url}
  target="_blank"
  rel="noopener noreferrer nofollow"
  class="group/card block overflow-hidden rounded-xl border border-line bg-surface-1 text-ink no-underline transition hover:border-line-strong {compact ? 'flex items-stretch' : ''}"
  title={card.url}
  aria-label={`Open link: ${card.title ? `${card.title} (${site})` : site}`}
>
  {#if card.image}
    <img
      src={card.image}
      alt=""
      class={compact ? "w-16 shrink-0 object-cover" : "max-h-44 w-full object-cover"}
      draggable="false"
    />
  {/if}
  <span class="block min-w-0 flex-1 px-3 py-2">
    <span class="flex items-center gap-1 text-[11px] font-semibold tracking-wide text-ink-faint uppercase">
      <Icon name="link" size={11} stroke={2.2} />
      <span class="truncate">{site}</span>
    </span>
    {#if card.title}
      <span class="mt-0.5 line-clamp-2 block text-sm leading-snug font-semibold group-hover/card:underline">{card.title}</span>
    {/if}
    {#if card.description && !compact}
      <span class="mt-0.5 line-clamp-2 block text-xs leading-snug text-ink-dim">{card.description}</span>
    {/if}
    {#if plain || compact}
      <span class="mt-0.5 block truncate text-xs text-ink-dim">{card.url}</span>
    {/if}
  </span>
</a>
