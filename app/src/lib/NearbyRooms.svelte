<script lang="ts">
  // "Nearby rooms" on the landing screen (0.6): the rooms on this server whose
  // owners listed them, with a button to ask to join one. It runs its own
  // browsing connection (DiscoveryClient) and hides itself when the server
  // cannot list rooms. Approval hands back the room code and a one-time token;
  // the parent joins with them. Lives inside the join form, so every button is
  // type="button".
  import { onMount } from "svelte";
  import type { RoomListing } from "@protocol";
  import { DiscoveryClient, type DiscoveryState } from "./discovery.ts";
  import Icon from "./Icon.svelte";

  let {
    url,
    nick,
    profileId,
    disabled = false,
    onadmitted,
  }: {
    url: string;
    nick: string;
    profileId: string;
    /** The parent is busy joining. */
    disabled?: boolean;
    onadmitted: (room: string, token: string) => void;
  } = $props();

  let rooms = $state<RoomListing[]>([]);
  let phase = $state<DiscoveryState>("idle");
  let hasList = $state(false);
  let asked = $state<{ listing: string; name: string; waiting: boolean } | null>(null);
  let result = $state<string>("");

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
    removed: "The room owner removed you from that room.",
    "already-member": "You are already in that room in another tab.",
    "nick-taken": "Someone in that room already uses that name. Pick a different name.",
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
      onadmitted(room, token);
    },
    onDenied: ({ reason }) => {
      asked = null;
      result = DENIED_TEXT[reason] ?? DENIED_TEXT["denied"]!;
    },
    onError: (code, message) => {
      asked = null;
      result = ERROR_TEXT[code] ?? message ?? "Something went wrong.";
    },
  });

  // Open once the address settles; a typed change in Advanced reconnects after a pause.
  $effect(() => {
    const target = url.trim();
    const timer = setTimeout(() => client.open(target), 300);
    return () => clearTimeout(timer);
  });
  onMount(() => () => client.close());

  const nickOk = $derived(nick.trim().length > 0 && nick.trim().length <= 32);
  const visible = $derived(phase === "open" || (phase === "closed" && hasList));

  function ask(room: RoomListing): void {
    if (!nickOk || asked || room.state !== "open") return;
    result = "";
    asked = { listing: room.id, name: room.name, waiting: false };
    client.requestJoin(room.id, nick.trim(), profileId);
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
        <span class="text-hue-green"><Icon name="wifi" size={15} /></span> Nearby rooms
      </h2>
      {#if phase === "closed"}
        <button
          type="button"
          class="flex items-center gap-1 text-xs font-semibold text-hue-violet hover:underline"
          onclick={() => client.open(url.trim())}
        >
          <Icon name="retry" size={13} /> Reconnect
        </button>
      {/if}
    </div>

    {#if rooms.length === 0}
      <p class="rounded-xl border border-dashed border-line px-3.5 py-3 text-xs text-ink-dim">
        No rooms are visible right now. Ask someone for a code, or make a new room.
      </p>
    {:else}
      <ul class="space-y-2">
        {#each rooms as room (room.id)}
          {@const mine = asked?.listing === room.id}
          <li class="flex items-center gap-3 rounded-xl border border-line bg-surface-0 px-3.5 py-2.5">
            <span class="chip size-9 shrink-0 text-hue-cyan"><Icon name="people" size={18} /></span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-semibold">{room.name}</span>
              <span class="block text-xs text-ink-dim">
                {room.count} of {room.capacity} people
                {#if room.state === "full"}
                  · <span class="font-semibold text-hue-amber">Full</span>
                {:else if room.state === "closed"}
                  · <span class="font-semibold text-hue-rose">Closed</span>
                {/if}
              </span>
            </span>
            {#if mine}
              <button
                type="button"
                class="shrink-0 rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-semibold transition hover:bg-surface-3"
                onclick={cancel}
              >
                Cancel
              </button>
            {:else}
              <button
                type="button"
                class="shrink-0 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink transition hover:opacity-90 disabled:opacity-40"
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

    {#if asked}
      <p class="flex items-start gap-2 rounded-xl bg-surface-2 px-3.5 py-2.5 text-xs" role="status">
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
      <p class="flex items-start gap-2 text-xs text-hue-amber" role="alert">
        <Icon name="info" size={15} class="mt-0.5" /> {result}
      </p>
    {/if}
  </section>
{/if}
