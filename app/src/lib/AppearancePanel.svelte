<script lang="ts">
  import { defaults, loadAppearance, palettes, updateAppearance, type Appearance } from "./appearance.ts";
  import Icon from "./Icon.svelte";
  import Avatar from "./Avatar.svelte";

  const initial = loadAppearance();
  let prefs = $state(initial);
  let stored = $state(true);
  let hex = $state(initial.primary);
  const validHex = $derived(/^#?[a-f\d]{6}$/i.test(hex));
  const sizes = [14, 16, 18] as const;

  function choose(patch: Partial<Appearance>): void {
    prefs = { ...prefs, ...patch };
    if (patch.primary) hex = patch.primary;
    stored = updateAppearance(prefs);
  }

  function editHex(value: string): void {
    hex = value.trim();
    if (validHex) choose({ primary: "#" + hex.replace(/^#/, "").toLowerCase() });
  }
</script>

<div class="card mt-4 space-y-5 p-4 sm:p-5">
  <div class="flex flex-wrap items-center justify-between gap-2">
    <h3 class="font-semibold">Your workspace</h3>
    <button class="btn btn-sm btn-ghost" onclick={() => choose(defaults)}>Reset workspace</button>
  </div>
  <div class="flex overflow-hidden rounded-xl border border-line-strong" aria-label="Appearance preview">
    <div class="mini-sidebar grid w-[32%] shrink-0 content-center gap-2 p-2" aria-hidden="true">
      <span class="truncate px-1 text-xs font-bold text-white">LAN Chat</span>
      <span class="mini-selected truncate rounded-md px-1.5 py-1 text-xs font-semibold"># studio</span>
      <span class="mx-1 h-1.5 w-2/3 rounded-full bg-white/30"></span>
    </div>
    <div class="min-w-0 flex-1 bg-surface-0 p-3">
      <div class="flex items-start gap-2">
        <Avatar nick="Ana" px={30} />
        <div class="min-w-0"><b class="text-sm">Ana</b><p class="message-copy break-words">Looks good!</p></div>
      </div>
      <div class="mt-3 flex items-center justify-between rounded-lg border border-line px-2 py-1" class:snug={prefs.compact}>
        <Icon name="paperclip" size={15} />
        <span class="grid h-7 w-10 place-items-center rounded-md bg-accent text-accent-ink"><Icon name="send" size={16} /></span>
      </div>
    </div>
  </div>

  <fieldset>
    <legend class="mb-2 text-sm font-semibold">Colour palette</legend>
    <div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {#each palettes as preset}
        <button class="palette flex items-center gap-2 rounded-lg border border-line-strong p-2 text-xs font-medium"
          aria-pressed={prefs.palette === preset.name}
          onclick={() => choose({ palette: preset.name, primary: preset.primary })}>
          <span class="flex size-6 shrink-0 overflow-hidden rounded-lg" style:background={preset.sidebar}>
            <span class="ml-auto w-2/5" style:background={preset.primary}></span>
          </span>
          {preset.name}
        </button>
      {/each}
    </div>
  </fieldset>

  <div class="flex flex-wrap items-center justify-between gap-2">
    <label class="text-sm font-semibold" for="primary-colour">Primary colour</label>
    <div class="flex items-center gap-2">
      <input aria-label="Primary colour hex" aria-invalid={!validHex} aria-describedby={validHex ? undefined : "hex-hint"}
        class="h-10 w-24 rounded-md border border-line-strong px-2 font-mono text-sm uppercase focus-visible:border-ink focus-visible:ring-1 focus-visible:ring-ink aria-invalid:border-bad"
        type="text" autocomplete="off" spellcheck="false" value={hex}
        oninput={(e) => editHex(e.currentTarget.value)}
        onkeydown={(e) => { if (e.key === "Escape") hex = prefs.primary; }} />
      <input id="primary-colour" class="h-10 w-14 cursor-pointer rounded-md border border-line-strong p-1" type="color"
        value={prefs.primary} oninput={(e) => choose({ primary: e.currentTarget.value })} />
    </div>
    {#if !validHex}
      <p id="hex-hint" class="w-full text-sm text-bad" role="status">Use six hex digits, like #5646D8. <button class="underline" onclick={() => (hex = prefs.primary)}>Undo</button></p>
    {/if}
  </div>
  <fieldset class="flex flex-wrap items-center justify-between gap-2">
    <legend class="float-left mr-auto text-sm font-semibold">Message size</legend>
    <div class="segmented">
      {#each sizes as size}
        <button class="min-h-9 px-3 text-sm" aria-pressed={prefs.size === size} onclick={() => choose({ size })}>{size} px</button>
      {/each}
    </div>
  </fieldset>
  <label class="flex cursor-pointer items-center justify-between gap-3 text-sm font-medium">
    Compact spacing
    <input type="checkbox" class="size-5 shrink-0" checked={prefs.compact} onchange={(e) => choose({ compact: e.currentTarget.checked })} />
  </label>
  <label class="flex cursor-pointer items-center justify-between gap-3 text-sm font-medium">
    Show message previews in the desktop sidebar
    <input type="checkbox" class="size-5 shrink-0" checked={prefs.previews} onchange={(e) => choose({ previews: e.currentTarget.checked })} />
  </label>
  <label class="flex cursor-pointer items-center justify-between gap-3 text-sm font-medium">
    <span>Animate backgrounds <small class="block text-ink-dim">Follows your device’s reduced motion setting.</small></span>
    <input type="checkbox" class="size-5 shrink-0" checked={prefs.motion} onchange={(e) => choose({ motion: e.currentTarget.checked })} />
  </label>
  <p class="text-xs text-ink-dim" role="status">
    {stored ? "Changes apply immediately in this browser." : "Browser storage is unavailable. Changes last until you reload."}
  </p>
</div>

<style>
  .mini-sidebar { background: var(--workspace-base); }
  .mini-selected { background: var(--workspace-selection); color: color-mix(in srgb, var(--workspace-base) 70%, #000); }
  .snug { margin-top: 0.25rem; }
  .palette:hover { background: var(--color-surface-2); }
  .palette[aria-pressed="true"] { border-color: var(--color-ink); box-shadow: 0 0 0 1px var(--color-ink); }
  input[type="color"]:focus-visible { outline: 2px solid var(--color-ink); outline-offset: 2px; }
</style>
