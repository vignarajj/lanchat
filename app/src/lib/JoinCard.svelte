<script lang="ts">
  // Join flow. Every signaling state and server error is still surfaced, but
  // in plain language; the signaling URL lives under "Advanced" because the
  // bundled app already knows it (same origin).
  import { untrack } from "svelte";
  import { defaultSignalingUrl, newRoomCode, type SignalingState } from "./signaling.ts";
  import { roomFromSearch } from "./invite.ts";
  import type { ThemePref } from "./theme.ts";
  import Icon from "./Icon.svelte";
  import Logo from "./Logo.svelte";
  import NearbyRooms from "./NearbyRooms.svelte";

  let {
    phase,
    stateDetail,
    error,
    taken,
    initialNick,
    profileId,
    storageWarning = "",
    moveNotice = "",
    themePref,
    ontheme,
    onjoin,
  }: {
    phase: SignalingState;
    stateDetail: string;
    error: { code: string; message: string } | null;
    taken: string;
    initialNick: string;
    /** This browser's profile id, sent with a request to join a nearby room. */
    profileId: string;
    storageWarning?: string;
    /** Shown while this device waits to receive history from another one. */
    moveNotice?: string;
    themePref: ThemePref;
    ontheme: (pref: ThemePref) => void;
    onjoin: (url: string, room: string, nick: string, passcode?: string, admit?: string) => void;
  } = $props();

  const defaultUrl = defaultSignalingUrl(typeof location !== "undefined" ? location : null, import.meta.env.DEV);
  let url = $state(defaultUrl);
  // An invite link (QR code) carries the room code: fill it in, but still
  // let the person check their name and press Join themselves.
  const invited = typeof location !== "undefined" ? roomFromSearch(location.search) : null;
  let code = $state(invited ?? "");
  let nick = $state(untrack(() => initialNick));
  let created = $state(false);
  let nickInput = $state<HTMLInputElement | null>(null);
  let passcode = $state("");
  let passcodeInput = $state<HTMLInputElement | null>(null);
  // The room asked for a passcode: keep the field until the person joins.
  let passcodeAsked = $state(false);
  const PASSCODE_CODES = ["passcode-required", "passcode-wrong", "passcode-locked-out"];

  // Keyed on the code (a string), so a re-render of the same error does not
  // disturb what the person is typing.
  const errorCode = $derived(error?.code ?? "");
  $effect(() => {
    if (!PASSCODE_CODES.includes(errorCode)) return;
    passcodeAsked = true;
    untrack(() => passcodeInput?.select());
  });
  $effect(() => {
    // The field has just appeared: put the cursor in it.
    passcodeInput?.focus();
  });

  $effect(() => {
    if (invited && nickInput && nick.trim().length === 0) nickInput.focus();
  });

  const ERROR_TEXT: Record<string, string> = {
    "version-mismatch": "This page is out of date. Reload to get the latest version.",
    "room-full": "That room already has 5 people. Try another code.",
    "room-capacity": "The server is full right now. Try again in a moment.",
    "bad-code": "Room codes are exactly 6 letters or digits.",
    throttled: "Too many requests. Wait a moment and try again.",
    "session-taken": "You opened this room in another tab or on another device.",
    "room-locked": "The room owner has locked this room. Ask them to unlock it.",
    "passcode-required": "This room needs a passcode. Ask the room owner for it.",
    "passcode-wrong": "That passcode is not right. Check it and try again.",
    "passcode-locked-out": "Too many wrong passcodes. Wait a minute, then try again.",
    removed: "The room owner removed you from this room.",
  };

  const busy = $derived(phase === "connecting" || phase === "reconnecting");
  const cleanCode = $derived(code.trim().toUpperCase());
  const ready = $derived(
    cleanCode.length === 6 && nick.trim().length > 0 && !busy && (!passcodeAsked || passcode.trim().length > 0),
  );

  function generate(): void {
    code = newRoomCode();
    created = true;
  }

  function submit(e: SubmitEvent): void {
    e.preventDefault();
    if (!ready) return;
    onjoin(url.trim(), cleanCode, nick.trim(), passcodeAsked ? passcode.trim() : undefined);
  }

  const themes: { id: ThemePref; icon: "sun" | "moon" | "monitor"; label: string }[] = [
    { id: "light", icon: "sun", label: "Light theme" },
    { id: "dark", icon: "moon", label: "Dark theme" },
    { id: "system", icon: "monitor", label: "Match system theme" },
  ];
</script>

<div class="flex min-h-full flex-col px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
  <div class="flex items-center justify-between">
    <div class="flex items-center gap-2.5">
      <Logo px={32} />
      <span class="font-semibold tracking-tight">LAN Chat</span>
    </div>
    <div class="flex rounded-full border border-line bg-surface-1 p-0.5" role="radiogroup" aria-label="Theme">
      {#each themes as option (option.id)}
        <button
          type="button"
          class="grid size-8 place-items-center rounded-full transition {themePref === option.id
            ? 'bg-surface-3 text-ink'
            : 'text-ink-faint hover:text-ink'}"
          role="radio"
          aria-checked={themePref === option.id}
          aria-label={option.label}
          title={option.label}
          onclick={() => ontheme(option.id)}
        >
          <Icon name={option.icon} size={16} />
        </button>
      {/each}
    </div>
  </div>

  <div class="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-10">
    <div class="animate-rise">
      <h1 class="text-3xl font-semibold tracking-tight sm:text-4xl">Chat on your network.</h1>
      <p class="mt-2 text-ink-dim">
        Messages, files and photos go device to device. No accounts, no cloud.
      </p>
      <ul class="mt-5 flex flex-wrap gap-2 text-xs font-medium">
        <li class="flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1">
          <span class="text-hue-green"><Icon name="shield" size={14} /></span> Private
        </li>
        <li class="flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1">
          <span class="text-hue-amber"><Icon name="zap" size={14} /></span> Direct
        </li>
        <li class="flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1">
          <span class="text-hue-blue"><Icon name="wifi" size={14} /></span> LAN only
        </li>
      </ul>
    </div>

    {#if moveNotice}
      <p class="mt-8 flex items-start gap-2.5 rounded-2xl border border-hue-blue/30 bg-hue-blue/10 px-4 py-3 text-sm" role="status">
        <span class="text-hue-blue"><Icon name="devices" size={18} /></span>
        <span>{moveNotice}</span>
      </p>
    {/if}
    <form
      class="mt-8 animate-rise space-y-5 rounded-card border border-line bg-surface-1 p-5 shadow-2xl shadow-black/10 sm:p-6"
      onsubmit={submit}
    >
      <div class="space-y-1.5">
        <label class="text-sm font-medium" for="nick">Your name</label>
        <input
          bind:this={nickInput}
          id="nick"
          class="w-full rounded-xl border border-line bg-surface-0 px-3.5 py-2.5 transition outline-none placeholder:text-ink-faint focus:border-ink"
          bind:value={nick}
          maxlength="32"
          placeholder="How others will see you"
          autocomplete="nickname"
        />
      </div>

      <NearbyRooms
        {url}
        {nick}
        {profileId}
        disabled={busy}
        onadmitted={(room, token) => onjoin(url.trim(), room, nick.trim(), undefined, token)}
      />

      <div class="space-y-1.5">
        <div class="flex items-center justify-between">
          <label class="text-sm font-medium" for="code">Room code</label>
          <button
            type="button"
            class="flex items-center gap-1 text-xs font-semibold text-hue-violet hover:underline"
            onclick={generate}
          >
            <Icon name="sparkles" size={14} /> New code
          </button>
        </div>
        <input
          id="code"
          class="w-full rounded-xl border border-line bg-surface-0 px-3.5 py-2.5 font-mono text-lg tracking-[0.35em] uppercase transition outline-none placeholder:tracking-[0.35em] placeholder:text-ink-faint focus:border-ink"
          bind:value={code}
          oninput={() => {
            created = false;
            passcodeAsked = false;
            passcode = "";
          }}
          maxlength="6"
          placeholder="ABC234"
          spellcheck="false"
          autocomplete="off"
          aria-describedby="code-help"
        />
        <p id="code-help" class="text-xs text-ink-dim">
          {created
            ? "New room. Share this code with people on your network."
            : invited && cleanCode === invited
              ? "You were invited to this room. Check your name, then join."
              : "Enter a code someone shared, or make a new one."}
        </p>
      </div>

      {#if passcodeAsked}
        <div class="space-y-1.5">
          <label class="text-sm font-medium" for="passcode">Room passcode</label>
          <input
            bind:this={passcodeInput}
            id="passcode"
            type="password"
            class="w-full rounded-xl border border-line bg-surface-0 px-3.5 py-2.5 transition outline-none placeholder:text-ink-faint focus:border-ink"
            bind:value={passcode}
            maxlength="32"
            placeholder="From the room owner"
            autocomplete="off"
            spellcheck="false"
          />
        </div>
      {/if}

      <button
        type="submit"
        disabled={!ready}
        class="flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3 font-semibold text-accent-ink transition hover:opacity-90 disabled:opacity-40"
      >
        {#if busy}
          <Icon name="retry" size={18} class="animate-spin [animation-duration:1.2s]" />
          {phase === "reconnecting" ? "Reconnecting…" : "Connecting…"}
        {:else}
          {created ? "Create room" : "Join room"}
          <Icon name="chevron" size={18} />
        {/if}
      </button>

      {#if phase === "dead" && !error && !taken}
        <p class="flex items-start gap-2 text-sm text-hue-rose" role="alert">
          <Icon name="alert" size={18} /> Couldn't reach the room server. Check the address under Advanced, then try again.
        </p>
      {/if}
      {#if taken}
        <p class="flex items-start gap-2 text-sm text-hue-amber" role="alert"><Icon name="info" size={18} /> {taken}</p>
      {/if}
      {#if error}
        <p class="flex items-start gap-2 text-sm text-hue-rose" role="alert">
          <Icon name="alert" size={18} /> {ERROR_TEXT[error.code] ?? error.message}
        </p>
      {/if}
      {#if storageWarning}
        <p class="flex items-start gap-2 text-sm text-hue-amber" role="alert">
          <Icon name="database" size={18} /> {storageWarning}
        </p>
      {/if}

      <details class="group border-t border-line pt-4" open={url !== defaultUrl}>
        <summary class="flex list-none items-center gap-1.5 text-xs font-medium text-ink-dim hover:text-ink [&::-webkit-details-marker]:hidden">
          <Icon name="chevron" size={14} class="transition group-open:rotate-90" /> Advanced
        </summary>
        <div class="mt-3 space-y-1.5">
          <label class="text-xs text-ink-dim" for="url">Room server address</label>
          <input
            id="url"
            class="w-full rounded-xl border border-line bg-surface-0 px-3 py-2 font-mono text-sm transition outline-none focus:border-ink"
            bind:value={url}
            spellcheck="false"
          />
          {#if stateDetail && phase !== "online"}
            <p class="text-[11px] text-ink-faint">Last status: {stateDetail}</p>
          {/if}
        </div>
      </details>
    </form>
  </div>
</div>
