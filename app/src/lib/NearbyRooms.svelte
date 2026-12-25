<script lang="ts">
  // "Nearby rooms" on the landing screen (0.6): the rooms on this server whose
  // owners listed them, with a button to ask to join one. It runs its own
  // browsing connection (DiscoveryClient) and hides itself when the server
  // cannot list rooms. Approval hands back the room code and a one-time token;
  // the parent joins with them. Lives inside the join form, so every button is
  // type="button".
  import { onMount, untrack } from "svelte";
  import { PIN_PATTERN, type RoomListing } from "@protocol";
  import type { Prover } from "./signaling.ts";
  import { DiscoveryClient, type DiscoveryState } from "./discovery.ts";
  import Icon from "./Icon.svelte";
  import { admin } from "./admin.svelte.ts";

  let {
    url,
    nick,
    profileId,
    disabled = false,
    prove,
    onadmitted,
  }: {
    url: string;
    nick: string;
    profileId: string;
    /** The parent is busy joining. */
    disabled?: boolean;
    /** Signs the server's challenge with this browser's device key. */
    prove?: Prover;
    /** `pin` is the one typed to ask, when the name has one. */
    onadmitted: (room: string, token: string, pin?: string) => void;
  } = $props();

  let rooms = $state<RoomListing[]>([]);
  let phase = $state<DiscoveryState>("idle");
  let hasList = $state(false);
  let asked = $state<{ listing: string; name: string; waiting: boolean } | null>(null);
  let result = $state<string>("");
  /** The room whose members are not asked until the PIN for this name is given. */
  let pinFor = $state<{ listing: string; name: string } | null>(null);
  let pin = $state("");
  // The PIN is for one name: a different one starts again.
  $effect(() => {
    void nick;
    pinFor = null;
    pin = "";
  });

  const DENIED_TEXT: Record<string, string> = {
    denied: "They said no this time.",
    expired: "No one answered in time. Try again, or ask someone for the code.",
    closed: "That room is no longer taking people.",
  };
  const ERROR_TEXT: Record<string, string> = {
    "request-cooldown": "That room said no a moment ago. Try again in a few minutes.",
    "room-full": "That room is full.",
    "room-locked": "That room is closed to new people.",
    "request-unavailable": "That room is not available any more.",
    "request-pending": "You already have a request open.",
    "request-limit": "That room has too many requests waiting. Try again soon.",
    "request-rate": "Too many requests. Wait a minute, then try again.",
    removed: "You were removed from that room.",
    "room-deleted": "That room was deleted.",
    "already-member": "You are already in that room in another tab.",
    "nick-taken": "Someone in that room already uses that name. Pick a different name.",
    "pin-wrong": "That PIN is not right. Check it and try again.",
    "pin-locked-out": "Too many wrong PINs. Wait 15 minutes, then try again.",
    "identity-invalid": "This browser could not prove who it is. Reload the page and try again.",
    throttled: "Too many requests. Wait a moment and try again.",
  };

  const client = new DiscoveryClient({
    onState: (next) => {
      phase = next;
      if (next === "closed" && asked) {
        asked = null;
        result = "Lost the connection to the room server. Try again.";
      }
    },
    onRooms: (list) => {
      rooms = list;
      hasList = true;
    },
    onSent: () => {
      if (asked) asked = { ...asked, waiting: true };
    },
    onApproved: ({ room, token }) => {
      asked = null;
      result = "";
      // The request is settled; the browsing connection is no longer needed.
      client.close();
      const typed = pin;
      pinFor = null;
      pin = "";
      onadmitted(room, token, typed || undefined);
    },
    onDenied: ({ reason }) => {
      asked = null;
      result = DENIED_TEXT[reason] ?? DENIED_TEXT["denied"]!;
    },
    onError: (code, message) => {
      const listing = asked;
      asked = null;
      if (listing && (code === "pin-required" || code === "pin-wrong")) {
        pinFor = { listing: listing.listing, name: listing.name };
        pin = "";
        result = code === "pin-wrong" ? ERROR_TEXT[code]! : "";
        return;
      }
      result = ERROR_TEXT[code] ?? message ?? "Something went wrong.";
    },
  }, undefined, untrack(() => prove));

  // Open once the address settles; a typed change in Advanced reconnects after a pause.
  $effect(() => {
    const target = url.trim();
    const timer = setTimeout(() => client.open(target), 300);
    return () => clearTimeout(timer);
  });
  onMount(() => () => client.close());

  const nickOk = $derived(nick.trim().length > 0 && nick.trim().length <= 32);
  const visible = $derived(phase === "open" || (phase === "closed" && hasList));

  function send(listing: string, name: string, typed?: string): void {
    result = "";
    asked = { listing, name, waiting: false };
    void client.requestJoin(listing, nick.trim(), profileId, typed);
  }

  function ask(room: RoomListing): void {
    if (!nickOk || asked || room.state !== "open") return;
    pinFor = null;
    pin = "";
    send(room.id, room.name);
  }

  function askWithPin(): void {
    if (!pinFor || !nickOk || asked || !PIN_PATTERN.test(pin)) return;
    send(pinFor.listing, pinFor.name, pin);
  }

  function cancel(): void {
    client.cancel();
    asked = null;
    result = "";
  }
</script>

{#if visible}
  <section class="space-y-2" aria-labelledby="nearby-title">
    <div class="flex items-center justify-between gap-2">
      <h2 id="nearby-title" class="flex items-center gap-1.5 text-sm font-medium">
        <Icon name="wifi" size={15} /> Nearby rooms
      </h2>
      {#if phase === "closed"}
        <button
          type="button"
          class="flex items-center gap-1 text-xs font-semibold underline-offset-4 hover:underline"
          onclick={() => client.open(url.trim())}
        >
          <Icon name="retry" size={13} /> Reconnect
        </button>
      {/if}
    </div>

    {#if rooms.length === 0}
      <p class="rounded-control border border-dashed border-line-strong px-3.5 py-3 text-xs text-ink-dim">
        No rooms are visible right now. Ask someone for a code{admin.config?.admin && !admin.signedIn ? "." : ", or make a new room."}
      </p>
    {:else}
      <ul class="space-y-2">
        {#each rooms as room (room.id)}
          {@const mine = asked?.listing === room.id}
          <li class="card flex items-center gap-3 px-3.5 py-2.5">
            <span class="chip size-9 max-sm:hidden"><Icon name="people" size={18} /></span>
            <span class="min-w-0 flex-1">
              <span class="block break-words text-sm font-semibold">{room.name}</span>
              <span class="block text-xs text-ink-dim">
                {room.count} of {room.capacity} people
                {#if room.state === "full"}
                  · <span class="font-semibold text-warn">Full</span>
                {:else if room.state === "closed"}
                  · <span class="font-semibold text-bad">Closed</span>
                {/if}
              </span>
            </span>
            {#if mine}
              <button
                type="button"
                class="btn btn-secondary btn-sm shrink-0"
                onclick={cancel}
              >
                Cancel
              </button>
            {:else}
              <button
                type="button"
                class="btn btn-primary btn-sm shrink-0"
                disabled={!nickOk || asked !== null || room.state !== "open" || disabled}
                title={!nickOk ? "Enter your name first" : room.state === "open" ? "" : room.state === "full" ? "This room is full" : "This room is closed"}
                aria-label={`Ask to join ${room.name}`}
                onclick={() => ask(room)}
              >
                Ask to join
              </button>
            {/if}
          </li>
        {/each}
      </ul>
      {#if !nickOk}
        <p class="text-xs text-ink-faint">Enter your name above to ask to join.</p>
      {/if}
    {/if}

    {#if pinFor && !asked}
      <div class="space-y-2 rounded-control bg-surface-2 px-3.5 py-2.5">
        <label class="block text-xs" for="ask-pin">
          The name <span class="font-semibold">{nick.trim()}</span> is taken in {pinFor.name}. If it is yours, enter its PIN to ask to join.
        </label>
        <div class="flex gap-2">
          <input
            id="ask-pin"
            type="password"
            inputmode="numeric"
            autocomplete="one-time-code"
            maxlength="6"
            class="field min-h-9 flex-1 py-1 tracking-[0.35em]"
            bind:value={pin}
            onkeydown={(event) => {
              // Inside the join form: Enter asks, it does not join.
              if (event.key !== "Enter") return;
              event.preventDefault();
              askWithPin();
            }}
          />
          <button type="button" class="btn btn-primary btn-sm shrink-0" disabled={!PIN_PATTERN.test(pin) || disabled} onclick={askWithPin}>
            Ask with PIN
          </button>
        </div>
      </div>
    {/if}

    {#if asked}
      <p class="flex items-start gap-2 rounded-control bg-surface-2 px-3.5 py-2.5 text-xs" role="status">
        <Icon name="retry" size={15} class="mt-0.5 animate-spin [animation-duration:1.6s]" />
        <span>
          {#if asked.waiting}
            Asked <span class="font-semibold">{asked.name}</span>. Waiting for someone there to let you in…
          {:else}
            Asking <span class="font-semibold">{asked.name}</span>…
          {/if}
        </span>
      </p>
    {/if}
    {#if result}
      <p class="flex items-start gap-2 text-xs text-warn" role="alert">
        <Icon name="info" size={15} class="mt-0.5" /> {result}
      </p>
    {/if}
  </section>
{/if}
