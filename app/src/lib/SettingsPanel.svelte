<script lang="ts">
  import { untrack } from "svelte";
  import type { Profile } from "./profile.ts";
  import type { ThemePref } from "./theme.ts";
  import { imageFileToAvatar } from "./avatar.ts";
  import Avatar from "./Avatar.svelte";

  let { profile, themePref, storageWarning, onsave, ontheme, onexport, onclear }: {
    profile: Profile;
    themePref: ThemePref;
    storageWarning: string;
    onsave: (patch: { nick?: string; avatar?: string }) => Promise<void>;
    ontheme: (pref: ThemePref) => void;
    onexport: () => void;
    onclear: () => void;
  } = $props();

  let nick = $state(untrack(() => profile.nick));
  let avatar = $state(untrack(() => profile.avatar));
  let message = $state("");

  $effect(() => {
    nick = profile.nick;
    avatar = profile.avatar;
  });

  async function save(): Promise<void> {
    message = "";
    try {
      await onsave({ nick, avatar });
      message = "Profile saved.";
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
  }

  async function upload(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    message = "";
    try {
      avatar = await imageFileToAvatar(file);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
  }
</script>

<section class="mx-auto max-w-2xl space-y-5 p-4">
  <h2 class="text-lg font-semibold">Settings</h2>

  {#if storageWarning}
    <p class="rounded-xl bg-surface-2 px-4 py-3 text-sm text-warn" role="alert">{storageWarning}</p>
  {/if}

  <div class="rounded-card bg-surface-1 p-4">
    <h3 class="font-semibold">Profile</h3>
    <div class="mt-3 flex items-center gap-4">
      <Avatar {avatar} {nick} px={64} />
      <div class="flex-1 space-y-2">
        <label class="block text-xs text-ink-dim" for="profile-nick">Nickname (1–32 characters)</label>
        <input
          id="profile-nick"
          class="w-full rounded-lg bg-surface-2 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-accent"
          maxlength="32"
          bind:value={nick}
        />
      </div>
    </div>
    <div class="mt-3 flex flex-wrap items-center gap-2">
      <label class="rounded-lg bg-surface-2 px-3 py-1.5 text-xs hover:bg-line">
        Upload JPEG/PNG
        <input type="file" accept="image/jpeg,image/png" class="hidden" onchange={upload} />
      </label>
      <input
        class="w-24 rounded-lg bg-surface-2 px-3 py-1.5 text-center text-lg outline-none focus:ring-2 focus:ring-accent"
        aria-label="Emoji avatar"
        maxlength="8"
        bind:value={avatar}
      />
      <button class="rounded-lg bg-accent px-4 py-1.5 text-sm font-semibold text-accent-ink" onclick={save}>
        Save profile
      </button>
      {#if message}<span class="text-xs text-ink-dim">{message}</span>{/if}
    </div>
  </div>

  <div class="rounded-card bg-surface-1 p-4">
    <h3 class="font-semibold">Theme</h3>
    <div class="mt-3 flex gap-2" role="radiogroup" aria-label="Theme">
      {#each ["light", "dark", "system"] as option}
        <button
          class="rounded-lg px-4 py-2 text-sm capitalize {themePref === option ? 'bg-accent text-accent-ink' : 'bg-surface-2 hover:bg-line'}"
          role="radio"
          aria-checked={themePref === option}
          onclick={() => ontheme(option as ThemePref)}
        >
          {option}
        </button>
      {/each}
    </div>
  </div>

  <div class="rounded-card bg-surface-1 p-4">
    <h3 class="font-semibold">Local data</h3>
    <p class="mt-1 text-xs text-ink-dim">
      History and accepted files stay in this browser's IndexedDB. Browser storage is best-effort and
      may be evicted; export anything you need to keep. Clearing never deletes copies other people
      already received.
    </p>
    <div class="mt-3 flex flex-wrap gap-2">
      <button class="rounded-lg bg-surface-2 px-4 py-2 text-sm hover:bg-line" onclick={onexport}>
        Export all chats (JSON)
      </button>
      <button class="rounded-lg bg-bad px-4 py-2 text-sm font-semibold text-white" onclick={onclear}>
        Clear all history
      </button>
    </div>
  </div>

  <p class="text-xs text-ink-dim">
    LAN Chat · protocol v1 · local-only identity (not an authenticated account) · no cloud runtime
  </p>
</section>