<script lang="ts">
  // Join flow. Every signaling state and server error is still surfaced, but
  // in plain language; the signaling URL lives under "Advanced" because the
  // bundled app already knows it (same origin).
  import { untrack } from "svelte";
  import { defaultSignalingUrl, newRoomCode, type PinEntry, type Prover, type SignalingState } from "./signaling.ts";
  import { PIN_PATTERN } from "@protocol";
  import { roomFromSearch, validInviteCode } from "./invite.ts";
  import { forgetPeople } from "./known-people.ts";
  import { forgetRoom, loadRecentRooms, timeAgo, type RecentRoom, rememberCreated } from "./recent-rooms.ts";
  import type { ThemePref } from "./theme.ts";
  import Icon from "./Icon.svelte";
  import Logo from "./Logo.svelte";
  import { admin } from "./admin.svelte.ts";
  import { brand } from "./brand.svelte.ts";
  import NearbyRooms from "./NearbyRooms.svelte";
  import { loadAppearance, updateAppearance } from "./appearance.ts";
  import CertificateHelp from "./CertificateHelp.svelte";

  let motion = $state(loadAppearance().motion);
  function toggleMotion(): void {
    motion = !motion;
    updateAppearance({ ...loadAppearance(), motion });
  }

  let {
    phase,
    stateDetail,
    error,
    taken,
    initialNick,
    profileId,
    initialCode = "",
    storageWarning = "",
    moveNotice = "",
    themePref,
    ontheme,
    onjoin,
    prove,
    onreport,
  }: {
    phase: SignalingState;
    stateDetail: string;
    error: { code: string; message: string } | null;
    taken: string;
    initialNick: string;
    /** This browser's profile id, sent with a request to join a nearby room. */
    profileId: string;
    /** A room to start with in the code box (one that could not be rejoined). */
    initialCode?: string;
    storageWarning?: string;
    /** Shown while this device waits to receive history from another one. */
    moveNotice?: string;
    /** Save the problem report; offered when joining is not going well. */
    onreport: () => void;
    themePref: ThemePref;
    ontheme: (pref: ThemePref) => void;
    onjoin: (url: string, room: string, nick: string, passcode?: string, admit?: string, pins?: PinEntry) => void;
    /** Signs the server's challenge with this browser's device key, for asking to join a nearby room. */
    prove?: Prover;
  } = $props();

  const defaultUrl = defaultSignalingUrl(typeof location !== "undefined" ? location : null, import.meta.env.DEV);
  let url = $state(defaultUrl);
  // The server being typed under Advanced is asked about once it is complete.
  untrack(() => void admin.refresh(url));
  // An invite link (QR code) carries the room code: fill it in, but still
  // let the person check their name and press Join themselves.
  const invited = typeof location !== "undefined" ? roomFromSearch(location.search) : null;
  let code = $state(untrack(() => invited ?? initialCode));
  let nick = $state(untrack(() => initialNick));
  // People join with a code. Only a server that has no admin at all (a development or test server) lets
  // anyone make a room here; where there is an admin, rooms are made on the admin's page, /admin.
  let picked = $state<"join" | "create">("join");
  const canCreate = $derived(admin.config !== null && !admin.config.admin);
  const mode = $derived(canCreate ? picked : "join");
  let nickInput = $state<HTMLInputElement | null>(null);
  let passcode = $state("");
  let passcodeInput = $state<HTMLInputElement | null>(null);
  // The room asked for a passcode: keep the field until the person joins.
  let passcodeAsked = $state(false);
  // Read once: the form is built afresh each time the person is out of a room.
  let recent = $state<RecentRoom[]>(loadRecentRooms());

  // The PIN the room wants: a new one for a name that is free, or the one the name already has.
  let pinAsked = $state<"" | "new" | "known">("");
  let pin = $state("");
  let pinAgain = $state("");
  let pinInput = $state<HTMLInputElement | null>(null);
  /** The approval for a nearby room, kept so that answering a PIN prompt still uses it. */
  let admitted: { room: string; token: string } | null = null;

  /** A PIN belongs to one name in one room, so changing either starts again. */
  function forgetPin(): void {
    pinAsked = "";
    pin = "";
    pinAgain = "";
  }

  function rejoin(room: RecentRoom): void {
    code = room.code;
    passcode = "";
    passcodeAsked = false;
    forgetPin();
    if (!nick.trim()) {
      nickInput?.focus();
      return;
    }
    onjoin(url.trim(), room.code, nick.trim());
  }

  const PASSCODE_CODES = ["passcode-required", "passcode-wrong", "passcode-locked-out"];

  // Keyed on the code (a string), so a re-render of the same error does not
  // disturb what the person is typing.
  const errorCode = $derived(error?.code ?? "");
  $effect(() => {
    // A room that has just turned this browser away is dropped from the list.
    if (errorCode === "removed" || errorCode === "room-deleted") recent = loadRecentRooms();
  });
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
    if (!errorCode.startsWith("pin-")) return;
    pinAsked = errorCode === "pin-setup" || errorCode === "pin-reset" ? "new" : "known";
    pin = "";
    pinAgain = "";
    untrack(() => pinInput?.focus());
  });
  $effect(() => {
    pinInput?.focus();
  });

  $effect(() => {
    if (invited && nickInput && nick.trim().length === 0) nickInput.focus();
  });

  const ERROR_TEXT: Record<string, string> = {
    "version-mismatch": "This page is out of date. Reload to get the latest version.",
    "room-full": "That room is full. Try another code.",
    "room-capacity": "The server is full right now. Try again in a moment.",
    "bad-code": "Room codes are exactly 6 letters or digits.",
    "no-room": "There is no room with that code. Check it, or ask your admin for one.",
    throttled: "Too many requests. Wait a moment and try again.",
    "session-taken": "You opened this room in another tab or on another device.",
    "room-locked": "This room is locked. Ask the admin to unlock it.",
    "passcode-required": "This room needs a passcode. Ask the person who invited you.",
    "passcode-wrong": "That passcode is not right. Check it and try again.",
    "passcode-locked-out": "Too many wrong passcodes. Wait a minute, then try again.",
    removed: "You were removed from this room.",
    "room-deleted": "That room was deleted.",
    "nick-taken": "That name is in use. Return to the original tab or join with a different name.",
    "address-in-use": "This server allows one session per IP. Close the other session or ask the host to allow shared connections. Changing your name won’t help.",
    "pin-reset": "The admin reset your name. Choose a new PIN to join again.",
    "pin-wrong": "That PIN is not right. Check it and try again.",
    "pin-locked-out": "Too many wrong PINs. Wait 15 minutes, or join from the browser you usually use.",
    "identity-invalid": "This browser could not prove who it is. Reload the page and try again.",
    "people-capacity": "The server cannot take any more names. Ask your admin to reset one.",
  };
  /** Said by the PIN field itself, so not repeated as a problem. */
  const PIN_PROMPTS = ["pin-setup", "pin-required"];

  let rejected = $state("");
  // Increment the existing suffix on repeated conflicts, keeping the 32-character limit.
  const suggestion = $derived.by(() => {
    const name = nick.trim();
    const match = / (\d{1,6})$/.exec(name);
    const suffix = " " + (match ? Number(match[1]) + 1 : 2);
    const base = match ? name.slice(0, match.index) : name;
    return base.slice(0, 32 - suffix.length).replace(/[\uD800-\uDBFF]$/, "").trimEnd() + suffix;
  });
  $effect(() => {
    if (errorCode === "nick-taken" || errorCode === "address-in-use") {
      rejected = untrack(() => nick.trim() + "|" + cleanCode);
    } else rejected = "";
  });
  const busy = $derived(phase === "connecting" || phase === "reconnecting");
  const cleanCode = $derived(code.trim().toUpperCase());
  const invalidCode = $derived(/[^a-zA-Z0-9]/.test(code.trim()) || cleanCode.length > 6);
  const pinReady = $derived(pinAsked === "" || (PIN_PATTERN.test(pin) && (pinAsked === "known" || pin === pinAgain)));
  const ready = $derived(
    nick.trim().length > 0 &&
      !busy &&
      (mode === "create" || (!invalidCode && validInviteCode(cleanCode) && (!passcodeAsked || passcode.trim().length > 0) && pinReady)),
  );

  /** Join the room in the form with whatever it has been asked for so far. */
  function joinTyped(): void {
    const pins = pinAsked === "new" ? { newPin: pin } : pinAsked === "known" ? { pin } : undefined;
    onjoin(url.trim(), cleanCode, nick.trim(), passcodeAsked ? passcode.trim() : undefined, admitted?.room === cleanCode ? admitted.token : undefined, pins);
  }

  function submit(e: SubmitEvent): void {
    e.preventDefault();
    if (!ready) return;
    // Without an admin, a new room is the first person arriving with a fresh code.
    if (mode === "create") {
      const created = newRoomCode();
      rememberCreated(created);
      onjoin(url.trim(), created, nick.trim());
    }
    else joinTyped();
  }

  const themes: { id: ThemePref; icon: "sun" | "moon" | "monitor"; label: string }[] = [
    { id: "light", icon: "sun", label: "Light theme" },
    { id: "dark", icon: "moon", label: "Dark theme" },
    { id: "system", icon: "monitor", label: "Match system theme" },
  ];
</script>

<div class="flex min-h-full flex-col px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
  <div class="flex items-center justify-end gap-2">
    <button type="button" class="icon-btn motion-control" onclick={toggleMotion}
      aria-label={motion ? "Pause background animation" : "Play background animation"}
      title={motion ? "Pause background animation" : "Play background animation"}>
      <Icon name={motion ? "pause" : "play"} size={16} />
    </button>
    <div class="segmented" role="radiogroup" aria-label="Theme">
      {#each themes as option (option.id)}
        <button
          type="button"
          class="size-8"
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

  <div class="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-4 sm:py-10">
    <div class="flex animate-rise flex-col items-center gap-3">
      <Logo px={56} />
      <h1 class="max-w-full text-center text-3xl font-bold tracking-[-0.03em] break-words">{brand.name}</h1>
    </div>

    {#if moveNotice}
      <p class="banner banner-info mt-8 items-start!" role="status">
        <span class="banner-icon"><Icon name="devices" size={18} /></span>
        <span>{moveNotice}</span>
      </p>
    {/if}
    <form
      class="join-form card mt-4 animate-rise space-y-3 bg-surface-1 p-4 sm:mt-8 sm:space-y-5 sm:p-6"
      onsubmit={submit}
    >
      {#if canCreate}
        <div class="segmented" role="group" aria-label="Join or create a room">
          {#each [{ id: "join", label: "Join a room" }, { id: "create", label: "Create a room" }] as const as option (option.id)}
            <button type="button" class="min-h-9 flex-1 text-sm" aria-pressed={mode === option.id} onclick={() => (picked = option.id)}>
              {option.label}
            </button>
          {/each}
        </div>
      {/if}

      <div class="space-y-1.5">
        <label class="text-sm font-medium" for="nick">Your name</label>
        <input
          bind:this={nickInput}
          id="nick"
          class="field"
          bind:value={nick}
          oninput={forgetPin}
          maxlength="32"
          placeholder="How others will see you"
          autocomplete="nickname"
        />
      </div>

      <div class="space-y-5" hidden={mode !== "join"}>
        <div class="space-y-1.5">
          <label class="block text-sm font-medium" for="code">Room code</label>
          <input
            id="code"
            class="field font-mono text-lg tracking-[0.35em] uppercase placeholder:tracking-[0.35em]"
            bind:value={code}
            oninput={() => {
              passcodeAsked = false;
              passcode = "";
              forgetPin();
            }}
            maxlength="6"
            placeholder="ABC234"
            spellcheck="false"
            autocomplete="off"
            aria-invalid={invalidCode}
            aria-describedby="code-help"
          />
          <p id="code-help" class="text-xs {invalidCode ? 'text-bad' : 'text-ink-dim'}" aria-live="polite">
            {invalidCode ? "Use only letters A–Z and digits 0–9." : invited && cleanCode === invited
              ? "You were invited to this room. Check your name, then join."
              : "Enter six letters or digits from your host."}
          </p>
        </div>

        {#if passcodeAsked}
          <div class="space-y-1.5">
            <label class="text-sm font-medium" for="passcode">Room passcode</label>
            <input
              bind:this={passcodeInput}
              id="passcode"
              type="password"
              class="field"
              bind:value={passcode}
              maxlength="32"
              placeholder="From whoever invited you"
              autocomplete="off"
              spellcheck="false"
            />
          </div>
        {/if}

        {#if pinAsked}
          <div class="space-y-1.5">
            <label class="block text-sm font-medium" for="pin">{pinAsked === "new" ? "Choose a 6-digit PIN" : "Your 6-digit PIN"}</label>
            <input
              bind:this={pinInput}
              id="pin"
              type="password"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="6"
              class="field tracking-[0.35em]"
              bind:value={pin}
              aria-describedby="pin-help"
            />
            <p id="pin-help" class="text-xs text-ink-dim">
              {pinAsked === "new"
                ? "This keeps your name yours. You will need it to join from another browser."
                : "This name is taken here. If it is yours from another browser, enter its PIN."}
            </p>
          </div>
          {#if pinAsked === "new"}
            <div class="space-y-1.5">
              <label class="block text-sm font-medium" for="pin-again">Type the PIN again</label>
              <input
                id="pin-again"
                type="password"
                inputmode="numeric"
                autocomplete="one-time-code"
                maxlength="6"
                class="field tracking-[0.35em]"
                bind:value={pinAgain}
                aria-describedby="pin-again-help"
              />
              <p id="pin-again-help" class="text-xs text-bad" aria-live="polite">
                {pinAgain.length === 6 && pin !== pinAgain ? "The two PINs are not the same." : ""}
              </p>
            </div>
          {/if}
        {/if}

      </div>

      {#if mode === "create"}
        <p class="text-sm text-ink-dim">You get a code to share, and you decide who comes in.</p>
      {:else if admin.config?.admin && !admin.config.setUp}
        <p class="text-sm text-ink-dim">This server has no rooms yet. Whoever runs it sets it up first.</p>
      {/if}

      <button
        type="submit"
        disabled={!ready}
        class="btn btn-primary min-h-12 w-full text-base"
      >
        {#if busy}
          <Icon name="retry" size={18} class="animate-spin [animation-duration:1.2s]" />
          {phase === "reconnecting" ? "Reconnecting…" : "Connecting…"}
        {:else}
          {mode === "create" ? "Create room" : "Join room"}
          <Icon name="chevron" size={18} />
        {/if}
      </button>

      {#if !nick.trim()}
        <p class="-mt-2 text-center text-xs text-ink-dim">Enter your name to {mode === "create" ? "create a room" : "join"}.</p>
      {/if}

      {#if phase === "dead" && !error && !taken}
        <p class="flex items-start gap-2 text-sm text-bad" role="alert">
          <Icon name="alert" size={18} /> Couldn't reach the room server. Check the address under Advanced, then try again.
        </p>
      {/if}
      {#if taken}
        <p class="flex items-start gap-2 text-sm text-warn" role="alert"><Icon name="info" size={18} /> {taken}</p>
      {/if}
      {#if pinAsked === "known" && errorCode.startsWith("pin-")}
        <button type="button" class="btn btn-ghost btn-sm w-full" disabled={busy}
          onclick={() => {
            nick = suggestion;
            forgetPin();
            joinTyped();
          }}>Not you? Join as {suggestion}</button>
      {/if}
      {#if error && (error.code === "address-in-use" || error.code === "nick-taken")}
        {#if error.code === "address-in-use" ? rejected.endsWith("|" + cleanCode) : rejected === nick.trim() + "|" + cleanCode}
          <div class="rounded-control bg-surface-2 p-3 text-sm" role="status">
            <p>{ERROR_TEXT[error.code]}</p>
            {#if error.code === "nick-taken"}
              <button type="button" class="btn btn-secondary mt-2 w-full" disabled={!ready}
                onclick={() => {
                  nick = suggestion;
                  forgetPin();
                  joinTyped();
                }}>Join as {suggestion}</button>
            {/if}
          </div>
        {/if}
      {:else if error && !PIN_PROMPTS.includes(error.code)}
        <p class="flex items-start gap-2 text-sm text-bad" role="alert">
          <Icon name="alert" size={18} /> {ERROR_TEXT[error.code] ?? error.message}
        </p>
      {/if}
      {#if storageWarning}
        <p class="flex items-start gap-2 text-sm text-warn" role="alert">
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
            class="field font-mono text-sm"
            bind:value={url}
            onchange={() => admin.refresh(url)}
            spellcheck="false"
          />
          {#if stateDetail && phase !== "online"}
            <p class="text-[11px] text-ink-faint">Last status: {stateDetail}</p>
          {/if}
        </div>
      </details>
      <p class="text-xs text-ink-dim">Messages and files are encrypted in transit. Verify sender devices in People.</p>
      {#if mode === "join"}
        {#if recent.length > 0}
          <div class="space-y-1.5">
            <h2 class="text-sm font-medium">Recent rooms</h2>
            <ul class="card divide-y divide-line overflow-hidden bg-surface-0">
              {#each recent as room (room.code)}
                <li class="flex items-center gap-1 pr-1.5">
                  <button
                    type="button"
                    class="min-w-0 flex-1 px-3 py-2.5 text-left transition hover:bg-surface-2 disabled:opacity-50"
                    disabled={busy}
                    aria-label={`Join ${room.name ?? "room"} ${room.code}`}
                    onclick={() => rejoin(room)}
                  >
                    <span class="block truncate text-sm font-semibold">
                      {#if room.name}{room.name}{:else}<span class="font-mono tracking-[0.18em]">{room.code}</span>{/if}
                    </span>
                    <span class="block truncate text-xs text-ink-dim">
                      {room.name ? `${room.code} · ` : ""}{room.people.length > 0 ? `With ${room.people.join(", ")} · ` : ""}{timeAgo(room.at)}
                    </span>
                  </button>
                  <button
                    type="button"
                    class="icon-btn size-8"
                    aria-label={`Forget room ${room.code}`}
                    title="Forget this room"
                    onclick={() => {
                      forgetPeople(room.code);
                      recent = forgetRoom(room.code);
                    }}
                  >
                    <Icon name="x" size={14} />
                  </button>
                </li>
              {/each}
            </ul>
          </div>
        {/if}

        <NearbyRooms
          {url}
          {nick}
          {profileId}
          disabled={busy}
          {prove}
          onadmitted={(room, token, typed) => {
            code = room;
            forgetPin();
            admitted = { room, token };
            // The PIN given to ask is the PIN that joins.
            if (typed) {
              pinAsked = "known";
              pin = typed;
            }
            onjoin(url.trim(), room, nick.trim(), undefined, token, typed ? { pin: typed } : undefined);
          }}
        />
      {/if}
    </form>
    {#if admin.config && !admin.config.managedTls}<CertificateHelp />{/if}
    {#if error || taken || phase !== "idle"}
      <button type="button" class="btn btn-ghost btn-sm mx-auto mt-2" onclick={onreport}>
        <Icon name="file" size={14} /> Save diagnostics
      </button>
    {/if}
  </div>
</div>
