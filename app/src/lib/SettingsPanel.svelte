<script lang="ts">
  import { untrack } from "svelte";
  import type { Profile } from "./profile.ts";
  import type { ThemePref } from "./theme.ts";
  import { PROTOCOL_VERSION } from "@protocol";
  import { imageFileToAvatar } from "./avatar.ts";
  import Avatar from "./Avatar.svelte";
  import Icon, { type IconName } from "./Icon.svelte";
  import AiSettingsSection from "./AiSettingsSection.svelte";
  import type { AiService } from "./ai-service.ts";

  let { profile, themePref, storageWarning, ai, onsave, ontheme, onexport, onclear, onimport, onmove }: {
    profile: Profile;
    themePref: ThemePref;
    storageWarning: string;
    ai: AiService;
    onsave: (patch: { nick?: string; avatar?: string }) => Promise<void>;
    ontheme: (pref: ThemePref) => void;
    onexport: () => void;
    onclear: () => void;
    /** Merge an export file into this browser. */
    onimport: (file: File) => void;
    /** Show the QR code that moves this browser's history to another device. */
    onmove: () => void;
  } = $props();

  let importInput = $state<HTMLInputElement | null>(null);

  // The footer below says nothing leaves the network; say so when it can.
  let aiRev = $state(0);
  $effect(() => ai.subscribe(() => aiRev++));
  const aiCloud = $derived.by(() => {
    void aiRev;
    const target = ai.target();
    return ai.status() === "ready" && target?.kind === "cloud" ? target : null;
  });

  function picked(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) onimport(file);
  }

  let nick = $state(untrack(() => profile.nick));
  let avatar = $state(untrack(() => profile.avatar));
  let message = $state<{ text: string; ok: boolean } | null>(null);

  $effect(() => {
    nick = profile.nick;
    avatar = profile.avatar;
  });

  const dirty = $derived(nick.trim() !== profile.nick || avatar !== profile.avatar);
  const isImage = $derived(avatar.startsWith("data:image/"));

  async function save(): Promise<void> {
    message = null;
    try {
      await onsave({ nick, avatar });
      message = { text: "Saved", ok: true };
      setTimeout(() => (message = null), 2_000);
    } catch (error) {
      message = { text: error instanceof Error ? error.message : String(error), ok: false };
    }
  }

  async function upload(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    message = null;
    try {
      avatar = await imageFileToAvatar(file);
    } catch (error) {
      message = { text: error instanceof Error ? error.message : String(error), ok: false };
    }
  }

  const themes: { id: ThemePref; label: string; icon: IconName; hue: string }[] = [
    { id: "light", label: "Light", icon: "sun", hue: "text-hue-amber" },
    { id: "dark", label: "Dark", icon: "moon", hue: "text-hue-violet" },
    { id: "system", label: "System", icon: "monitor", hue: "text-hue-blue" },
  ];
</script>

{#snippet sectionTitle(text: string)}
  <h2 class="mb-2 px-1 text-[11px] font-semibold tracking-wider text-ink-faint uppercase">{text}</h2>
{/snippet}

<section class="space-y-7">
  <div>
    <h1 class="text-2xl font-semibold tracking-tight">Settings</h1>
    <p class="mt-1 text-sm text-ink-dim">Your profile and data live only in this browser.</p>
  </div>

  {#if storageWarning}
    <p class="flex items-center gap-2 rounded-2xl border border-hue-amber/30 bg-hue-amber/10 px-4 py-3 text-sm" role="alert">
      <span class="text-hue-amber"><Icon name="database" size={18} /></span>{storageWarning}
    </p>
  {/if}

  <div>
    {@render sectionTitle("Profile")}
    <div class="rounded-card border border-line bg-surface-1 p-4 sm:p-5">
      <div class="flex items-center gap-4">
        <div class="relative">
          <Avatar {avatar} {nick} seed={profile.id} px={72} />
          <label
            class="absolute -right-1 -bottom-1 grid size-8 place-items-center rounded-full bg-solid-blue text-white ring-4 ring-surface-1 transition outline-offset-2 hover:brightness-110 has-focus-visible:outline-2 has-focus-visible:outline-ink"
            title="Upload a photo"
          >
            <Icon name="camera" size={15} />
            <span class="sr-only">Upload a photo (JPEG or PNG)</span>
            <input type="file" accept="image/jpeg,image/png" class="sr-only" onchange={upload} />
          </label>
        </div>
        <div class="min-w-0 flex-1 space-y-1.5">
          <label class="block text-xs font-medium text-ink-dim" for="profile-nick">Display name</label>
          <input
            id="profile-nick"
            class="w-full rounded-xl border border-line bg-surface-0 px-3 py-2 transition outline-none focus:border-ink"
            maxlength="32"
            bind:value={nick}
          />
        </div>
      </div>
      <div class="mt-4 flex flex-wrap items-center gap-2">
        <label class="flex items-center gap-2 rounded-xl border border-line bg-surface-0 py-1 pr-1 pl-3 text-xs text-ink-dim">
          <span class="text-hue-amber"><Icon name="smile" size={15} /></span>
          Emoji
          <input
            class="w-14 rounded-lg bg-surface-2 px-2 py-1 text-center text-base text-ink outline-none focus:ring-1 focus:ring-ink"
            aria-label="Emoji avatar"
            maxlength="8"
            placeholder="🙂"
            value={isImage ? "" : avatar}
            oninput={(e) => (avatar = e.currentTarget.value)}
          />
        </label>
        {#if avatar}
          <button class="rounded-xl px-3 py-1.5 text-xs text-ink-dim hover:bg-surface-2 hover:text-ink" onclick={() => (avatar = "")}>
            Use initial
          </button>
        {/if}
        <span class="flex-1"></span>
        {#if message}
          <span class="flex items-center gap-1 text-xs {message.ok ? 'text-hue-green' : 'text-hue-rose'}" role="status">
            <Icon name={message.ok ? "check" : "alert"} size={14} />{message.text}
          </span>
        {/if}
        <button
          class="rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-accent-ink transition hover:opacity-90 disabled:opacity-30"
          disabled={!dirty}
          onclick={save}
        >
          Save
        </button>
      </div>
    </div>
  </div>

  <div>
    {@render sectionTitle("Appearance")}
    <div class="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Theme">
      {#each themes as option (option.id)}
        <button
          class="flex flex-col items-center gap-2 rounded-2xl border px-3 py-4 text-sm transition {themePref === option.id
            ? 'border-ink bg-surface-1 font-semibold'
            : 'border-line bg-surface-1 text-ink-dim hover:border-line-strong hover:text-ink'}"
          role="radio"
          aria-checked={themePref === option.id}
          onclick={() => ontheme(option.id)}
        >
          <span class="chip size-10 {option.hue}"><Icon name={option.icon} size={20} /></span>
          {option.label}
        </button>
      {/each}
    </div>
  </div>

  <AiSettingsSection {ai} />

  <div>
    {@render sectionTitle("Data & history")}
    <div class="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface-1">
      <button class="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-surface-2" onclick={onexport}>
        <span class="chip size-10 text-hue-blue"><Icon name="export" size={19} /></span>
        <span class="min-w-0 flex-1">
          <span class="block font-medium">Export all chats</span>
          <span class="block text-xs text-ink-dim">Messages and file details as a JSON file</span>
        </span>
        <span class="text-ink-faint"><Icon name="chevron" size={18} /></span>
      </button>
      <button class="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-surface-2" onclick={onmove}>
        <span class="chip size-10 text-hue-violet"><Icon name="devices" size={19} /></span>
        <span class="min-w-0 flex-1">
          <span class="block font-medium">Move to another device</span>
          <span class="block text-xs text-ink-dim">Scan a QR code on the new device to send it your chats</span>
        </span>
        <span class="text-ink-faint"><Icon name="chevron" size={18} /></span>
      </button>
      <input bind:this={importInput} type="file" accept=".json,application/json" class="hidden" onchange={picked} aria-label="History file" />
      <button class="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-surface-2" onclick={() => importInput?.click()}>
        <span class="chip size-10 text-hue-green"><Icon name="download" size={19} /></span>
        <span class="min-w-0 flex-1">
          <span class="block font-medium">Import history</span>
          <span class="block text-xs text-ink-dim">Add chats from an export file; nothing is duplicated</span>
        </span>
        <span class="text-ink-faint"><Icon name="chevron" size={18} /></span>
      </button>
      <button class="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-surface-2" onclick={onclear}>
        <span class="chip size-10 text-hue-rose"><Icon name="trash" size={19} /></span>
        <span class="min-w-0 flex-1">
          <span class="block font-medium text-hue-rose">Clear all history</span>
          <span class="block text-xs text-ink-dim">Removes chats and files from this browser only</span>
        </span>
        <span class="text-ink-faint"><Icon name="chevron" size={18} /></span>
      </button>
    </div>
    <p class="mt-2 px-1 text-xs text-ink-faint">
      Browsers may clear stored data when space runs low. Export anything you want to keep.
    </p>
  </div>

  <div class="flex items-start gap-3 rounded-card border border-line p-4">
    <span class="chip size-10 text-hue-green"><Icon name="shield" size={20} /></span>
    <div class="min-w-0 text-sm">
      <p class="font-medium">Stays on your network</p>
      <p class="mt-0.5 text-xs text-ink-dim">
        No accounts and no cloud. The server only introduces devices; messages travel directly between them.
      </p>
      {#if aiCloud}
        <p class="mt-1.5 text-xs text-hue-amber" data-testid="ai-footer-cloud">
          Exception: AI assist is set to a cloud model. A draft you choose to improve is sent to {aiCloud.host}.
        </p>
      {/if}
      <p class="mt-2 text-[11px] text-ink-faint">LAN Chat · protocol v{PROTOCOL_VERSION}</p>
    </div>
  </div>
</section>
