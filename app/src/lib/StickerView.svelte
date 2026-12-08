<script lang="ts">
  // Draws a sticker. Built-in artwork is a bundled constant (trusted markup);
  // a custom sticker is an image data URL that wire.ts already checked is a
  // PNG/JPEG/WebP data URL, shown through <img> (no script can run there).
  import type { Sticker } from "./wire.ts";
  import { CUSTOM_STICKER_PACK } from "./wire.ts";
  import { builtinSticker, stickerName } from "./stickers.ts";

  let { sticker, px = 128 }: { sticker: Sticker; px?: number } = $props();

  const builtin = $derived(sticker.pack === CUSTOM_STICKER_PACK ? undefined : builtinSticker(sticker.pack, sticker.id));
  const name = $derived(stickerName(sticker));
</script>

{#if sticker.pack === CUSTOM_STICKER_PACK && sticker.data}
  <img
    src={sticker.data}
    alt={name}
    width={px}
    height={px}
    class="block rounded-2xl object-cover"
    style:width="{px}px"
    style:height="{px}px"
    draggable="false"
  />
{:else if builtin}
  <span class="block [&>svg]:size-full" style:width="{px}px" style:height="{px}px" role="img" aria-label={name}>
    {@html builtin.svg}
  </span>
{:else}
  <span
    class="grid place-items-center rounded-2xl border border-dashed border-line text-xs text-ink-dim"
    style:width="{px}px"
    style:height="{px}px"
    role="img"
    aria-label="Sticker"
  >
    Sticker
  </span>
{/if}
