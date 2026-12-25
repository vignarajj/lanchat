<script lang="ts">
  import AppearancePanel from "./AppearancePanel.svelte";
  import AppLockSection from "./AppLockSection.svelte";
  import PinSection from "./PinSection.svelte";
  import type { PinChangeResult } from "./signaling.ts";
  import { isPhone } from "./device.ts";
  import { canNotify, notifyWanted, setNotifyWanted } from "./offer-alert.ts";
  import { untrack } from "svelte";
  import type { Profile } from "./profile.ts";
  import type { ThemePref } from "./theme.ts";
  import { PROTOCOL_VERSION } from "@protocol";
  import { imageFileToAvatar } from "./avatar.ts";
  import Avatar from "./Avatar.svelte";
  import LoadFailed from "./LoadFailed.svelte";
  import { screens } from "./screens.ts";
  import Icon, { type IconName } from "./Icon.svelte";
  import AiSettingsSection from "./AiSettingsSection.svelte";
  import { brand } from "./brand.svelte.ts";
  import type { AiService } from "./ai-service.ts";

  let { profile, themePref, storageWarning, storagePersisted = null, ai, onsave, ontheme, lockEnabled, onlockchange, onlock, onexport, onclear, onimport, onmove, onreport, onchangepin }: {
    profile: Profile;
    themePref: ThemePref;
    storageWarning: string;
    /** Whether the browser promised to keep this data; null when it cannot say. */
    storagePersisted?: boolean | null;
    ai: AiService;
    onsave: (patch: { nick?: string; avatar?: string }) => Promise<void>;
    ontheme: (pref: ThemePref) => void;
    /** A passphrase is needed to open the app. */
    lockEnabled: boolean;
    onlockchange: (current: string | null, next: string | null) => Promise<void>;
    onlock: () => void;
    onexport: () => void;
    onclear: () => void;
    /** Merge an export file into this browser. */
    onimport: (file: File) => void;
    /** Show the QR code that moves this browser's history to another device. */
    onmove: () => void;
    /** Save the problem report. */
    onreport: () => void;
    /** Change the rejoin PIN; needs the room server connection. */
    onchangepin: (pin: string, newPin: string) => Promise<PinChangeResult>;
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
  let picking = $state(false);
  let emojiButton = $state<HTMLButtonElement | null>(null);

  function closePicker(): void {
    picking = false;
    emojiButton?.focus();
  }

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

  const themes: { id: ThemePref; label: string; icon: IconName }[] = [
    { id: "light", label: "Light", icon: "sun" },
    { id: "dark", label: "Dark", icon: "moon" },
    { id: "system", label: "System", icon: "monitor" },
  ];

  let notify = $state(notifyWanted());
  let notifyBlocked = $state(false);

  async function toggleNotify(): Promise<void> {
    const wanted = !notify;
    notify = await setNotifyWanted(wanted);
    notifyBlocked = wanted && !notify;
  }
</script>

{#snippet sectionTitle(text: string)}
  <h2 class="section-title">{text}</h2>
{/snippet}

<section class="space-y-7">
  <div>
    <h1 class="text-2xl font-semibold tracking-tight">Settings</h1>
    <p class="mt-1 text-sm text-ink-dim">Your profile and data live only in this browser.</p>
  </div>

  {#if storageWarning}
    <p class="banner banner-warn" role="alert">
      <span class="banner-icon"><Icon name="database" size={18} /></span>{storageWarning}
    </p>
  {/if}

  <div>
    {@render sectionTitle("Profile")}
    <div class="card bg-surface-1 p-4 sm:p-5">
      <div class="flex items-center gap-4">
        <div class="relative">
          <Avatar {avatar} {nick} px={72} />
          <label
            class="absolute -right-1 -bottom-1 grid size-8 place-items-center rounded-full bg-accent text-accent-ink ring-4 ring-surface-1 transition outline-offset-2 hover:opacity-85 has-focus-visible:outline-2 has-focus-visible:outline-ink"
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
            class="field"
            maxlength="32"
            bind:value={nick}
          />
        </div>
      </div>
      <div class="mt-4 flex flex-wrap items-center gap-2">
        <button
          bind:this={emojiButton}
          type="button"
          class="btn btn-secondary"
          aria-haspopup="dialog"
          aria-expanded={picking}
          onclick={() => (picking = !picking)}
        >
          {#if avatar && !isImage}
            <span class="text-lg leading-none">{avatar}</span> Change emoji
          {:else}
            <Icon name="smile" size={16} /> Choose emoji
          {/if}
        </button>
        {#if avatar}
          <button class="btn btn-ghost btn-sm" onclick={() => (avatar = "")}>
            Use initial
          </button>
        {/if}
        <span class="flex-1"></span>
        {#if message}
          <span class="flex items-center gap-1 text-xs {message.ok ? 'text-good' : 'text-bad'}" role="status">
            <Icon name={message.ok ? "check" : "alert"} size={14} />{message.text}
          </span>
        {/if}
        <button
          class="btn btn-primary"
          disabled={!dirty}
          onclick={save}
        >
          Save
        </button>
      </div>
      {#if picking}
        {#await screens.emojiPicker() then m}
          <m.default
            emojiOnly
            onemoji={(char) => {
              avatar = char;
              closePicker();
            }}
            onclose={closePicker}
          />
        {:catch}
          <LoadFailed />
        {/await}
      {/if}
    </div>
  </div>

  <div>
    {@render sectionTitle("Appearance")}
    <div class="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Theme">
      {#each themes as option (option.id)}
        <button
          class="flex flex-col items-center gap-2 rounded-card border px-3 py-4 text-sm transition {themePref === option.id
            ? 'border-ink bg-surface-1 font-semibold ring-1 ring-ink'
            : 'border-line bg-surface-1 text-ink-dim hover:border-line-strong hover:text-ink'}"
          role="radio"
          aria-checked={themePref === option.id}
          onclick={() => ontheme(option.id)}
        >
          <span class="chip size-10 {themePref === option.id ? 'bg-accent! text-accent-ink' : ''}"><Icon name={option.icon} size={20} /></span>
          {option.label}
        </button>
      {/each}
    </div>
    <AppearancePanel />
  </div>

  {#if canNotify(isPhone(navigator))}
    <div>
      {@render sectionTitle("Alerts")}
      <div class="card flex items-center gap-3 bg-surface-1 p-4">
        <span class="chip size-10"><Icon name="file" size={19} /></span>
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-medium" id="notify-label">Notify me about incoming files</span>
          <span class="block text-xs text-ink-dim">
            {notifyBlocked ? "Notifications are blocked for this site in your browser's settings." : "A browser notification when this tab is in the background."}
          </span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={notify}
          aria-labelledby="notify-label"
          class="switch"
          onclick={toggleNotify}
        ></button>
      </div>
    </div>
  {/if}

  <AiSettingsSection {ai} />

  <AppLockSection enabled={lockEnabled} onchange={onlockchange} {onlock} />

  <PinSection onchange={onchangepin} />

  <div>
    {@render sectionTitle("Data & history")}
    {#if storagePersisted !== null}
      <p class="mb-2 px-1 text-xs text-ink-dim">Saved messages, files and notes are encrypted in this browser. {lockEnabled ? "Only your passphrase opens them." : "Turn on the app lock to stop other people using this browser from reading them."}</p>
      <p class="mb-2 px-1 text-xs text-ink-dim" data-storage-persisted={storagePersisted}>
        {storagePersisted
          ? "This browser has agreed to keep your chats."
          : "This browser has not promised to keep your chats and may clear them if it runs low on space. Export a copy now and then."}
      </p>
    {/if}
    <div class="card divide-y divide-line overflow-hidden bg-surface-1">
      <button class="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-surface-2" onclick={onexport}>
        <span class="chip size-10"><Icon name="export" size={19} /></span>
        <span class="min-w-0 flex-1">
          <span class="block font-medium">Export all chats</span>
          <span class="block text-xs text-ink-dim">A backup file with messages and file details, encrypted with a passphrase you choose</span>
        </span>
        <span class="text-ink-faint"><Icon name="chevron" size={18} /></span>
      </button>
      <button class="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-surface-2" onclick={onmove}>
        <span class="chip size-10"><Icon name="devices" size={19} /></span>
        <span class="min-w-0 flex-1">
          <span class="block font-medium">Move to another device</span>
          <span class="block text-xs text-ink-dim">Scan a QR code on the new device to send it your chats</span>
        </span>
        <span class="text-ink-faint"><Icon name="chevron" size={18} /></span>
      </button>
      <input bind:this={importInput} type="file" accept=".json,application/json" class="hidden" onchange={picked} aria-label="History file" />
      <button class="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-surface-2" onclick={() => importInput?.click()}>
        <span class="chip size-10"><Icon name="download" size={19} /></span>
        <span class="min-w-0 flex-1">
          <span class="block font-medium">Import history</span>
          <span class="block text-xs text-ink-dim">Add chats from an export file; nothing is duplicated</span>
        </span>
        <span class="text-ink-faint"><Icon name="chevron" size={18} /></span>
      </button>
      <button class="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-surface-2" onclick={onclear}>
        <span class="chip size-10 text-bad"><Icon name="trash" size={19} /></span>
        <span class="min-w-0 flex-1">
          <span class="block font-medium text-bad">Clear all history</span>
          <span class="block text-xs text-ink-dim">Removes chats and files from this browser only</span>
        </span>
        <span class="text-ink-faint"><Icon name="chevron" size={18} /></span>
      </button>
    </div>
    <p class="mt-2 px-1 text-xs text-ink-faint">
      Browsers may clear stored data when space runs low. Export anything you want to keep.
    </p>
  </div>

  <div>
    {@render sectionTitle("Something not working?")}
    <div class="card overflow-hidden bg-surface-1">
      <button class="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-surface-2" onclick={onreport}>
        <span class="chip size-10"><Icon name="file" size={19} /></span>
        <span class="min-w-0 flex-1">
          <span class="block font-medium">Save diagnostics</span>
          <span class="block text-xs text-ink-dim">A small file about connections and errors to send to whoever looks after this. No messages or names.</span>
        </span>
        <span class="text-ink-faint"><Icon name="chevron" size={18} /></span>
      </button>
    </div>
  </div>

  <div class="card flex items-start gap-3 p-4">
    <span class="chip size-10"><Icon name="shield" size={20} /></span>
    <div class="min-w-0 text-sm">
      <p class="font-medium">Stays on your network</p>
      <p class="mt-0.5 text-xs text-ink-dim">
        No accounts and no cloud. The server only introduces devices; messages travel directly between them.
      </p>
      {#if aiCloud}
        <p class="mt-1.5 text-xs text-warn" data-testid="ai-footer-cloud">
          Exception: AI assist is set to a cloud model. A draft you choose to improve is sent to {aiCloud.host}.
        </p>
      {/if}
      <p class="mt-2 text-[11px] text-ink-faint">{brand.name} · protocol v{PROTOCOL_VERSION}</p>
    </div>
  </div>
</section>
