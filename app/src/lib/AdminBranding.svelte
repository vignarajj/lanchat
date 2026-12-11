<script lang="ts">
  // The name and logo everyone on this server sees (0.9).
  import { APP_NAME_MAX, validAppName } from "@protocol";
  import { untrack } from "svelte";
  import { admin } from "./admin.svelte.ts";
  import { adminErrorText } from "./admin-api.ts";
  import { brand } from "./brand.svelte.ts";
  import { DEFAULT_NAME } from "./brand.ts";
  import { makeStickerData } from "./stickers.ts";
  import Icon from "./Icon.svelte";
  import Logo from "./Logo.svelte";

  let name = $state(untrack(() => (brand.name === DEFAULT_NAME ? "" : brand.name)));
  let error = $state("");
  let saved = $state(false);
  let busy = $state(false);
  let picker = $state<HTMLInputElement | null>(null);

  const next = $derived(name.trim());
  const unchanged = $derived((next || DEFAULT_NAME) === brand.name);

  async function save(change: { name?: string | null; logo?: string | null }): Promise<void> {
    busy = true;
    error = "";
    saved = false;
    try {
      await admin.setBranding(change);
      saved = true;
    } catch (failure) {
      error = adminErrorText(failure);
    } finally {
      busy = false;
    }
  }

  async function pickLogo(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    let logo: string;
    try {
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("type");
      logo = await makeStickerData(file, { fit: "contain" });
    } catch {
      error = "That image can't be used. Choose a PNG, JPEG or WebP, at least 16 pixels wide and tall.";
      return;
    }
    await save({ logo });
  }
</script>

<section class="space-y-3 border-t border-line pt-4" aria-label="Name and logo">
  <h3 class="section-title">Name and logo</h3>
  <form
    class="flex gap-2"
    onsubmit={(event) => {
      event.preventDefault();
      void save({ name: next === "" ? null : next });
    }}
  >
    <input
      class="field min-w-0 flex-1"
      aria-label="App name"
      placeholder={DEFAULT_NAME}
      maxlength={APP_NAME_MAX}
      autocomplete="off"
      bind:value={name}
      oninput={() => (saved = false)}
    />
    <button type="submit" class="btn btn-secondary" disabled={busy || unchanged || (next !== "" && !validAppName(next))}>Save name</button>
  </form>

  <div class="flex flex-wrap items-center gap-3">
    <Logo px={48} />
    <button type="button" class="btn btn-secondary" disabled={busy} onclick={() => picker?.click()}>
      <Icon name="image" size={16} /> Choose a logo
    </button>
    {#if brand.logo}
      <button type="button" class="btn btn-ghost" disabled={busy} onclick={() => save({ logo: null })}>Use the default</button>
    {/if}
    <input bind:this={picker} type="file" accept="image/png,image/jpeg,image/webp" class="hidden" onchange={pickLogo} />
  </div>

  {#if error}
    <p class="flex items-start gap-2 text-sm text-bad" role="alert"><Icon name="alert" size={18} /> {error}</p>
  {/if}
  <p class="text-xs text-ink-dim" aria-live="polite">
    {saved ? "Saved. Others see it when their page next loads." : "Shown on the sign-in screen, the sidebar and the browser tab."}
  </p>
</section>
