<script lang="ts">
  import { PASSCODE_MAX, PASSCODE_MIN, ROOM_NAME_MAX, validPasscode, validRoomName, type PeerInfo } from "@protocol";
  import { untrack } from "svelte";
  import type { ChannelState } from "./peer.ts";
  import type { RemotePeer } from "./messaging.ts";
  import type { RoomControlsState } from "./session.ts";
  import type { Announcement } from "./room-announce.ts";
  import { validAnnouncement } from "./room-announce.ts";
  import { ANNOUNCEMENT_MAX } from "./wire.ts";
  import Avatar from "./Avatar.svelte";
  import Icon from "./Icon.svelte";

  let {
    peers,
    selfId,
    room,
    channelStates,
    profiles,
    copied,
    roomState,
    announcement,
    oncopy,
    oninvite,
    onmessage,
    onnewgroup,
    onlock,
    onpasscode,
    onname,
    onvisible,
    onannounce,
    onclearannounce,
    onremove,
  }: {
    peers: PeerInfo[];
    selfId: string;
    room: string;
    channelStates: Record<string, ChannelState>;
    profiles: Record<string, RemotePeer>;
    copied: boolean;
    roomState: RoomControlsState;
    announcement: Announcement | null;
    oncopy: () => void;
    oninvite: () => void;
    onmessage: (peerId: string) => void;
    onnewgroup: () => void;
    onlock: (locked: boolean) => void;
    onpasscode: (passcode: string | null) => void;
    /** Name for the nearby-rooms list; null or blank goes back to the default. */
    onname: (name: string | null) => void;
    onvisible: (visible: boolean) => void;
    onannounce: (text: string) => boolean;
    onclearannounce: () => void;
    onremove: (peerId: string, nick: string) => void;
  } = $props();

  const others = $derived(peers.filter((p) => p.id !== selfId));
  const onlineCount = $derived(others.filter((p) => channelStates[p.id] === "open").length);
  const isOwner = $derived(roomState.owner !== null && roomState.owner === selfId);
  const ownerName = $derived.by(() => {
    const owner = roomState.owner;
    if (owner === null) return "";
    if (owner === selfId) return "you";
    return profiles[owner]?.nick ?? peers.find((p) => p.id === owner)?.nick ?? "";
  });

  const selfNick = $derived(peers.find((p) => p.id === selfId)?.nick ?? "Your");
  let nameDraft = $state(untrack(() => roomState.name ?? ""));
  $effect(() => {
    nameDraft = roomState.name ?? "";
  });
  const nameTrimmed = $derived(nameDraft.trim());
  const nameChanged = $derived(nameTrimmed !== (roomState.name ?? ""));
  const nameOk = $derived(nameTrimmed === "" || validRoomName(nameTrimmed));

  function saveName(e: SubmitEvent): void {
    e.preventDefault();
    if (!nameChanged || !nameOk) return;
    onname(nameTrimmed === "" ? null : nameTrimmed);
  }

  let passcodeDraft = $state("");
  let editingPasscode = $state(false);
  let announceDraft = $state("");
  const passcodeOk = $derived(validPasscode(passcodeDraft));
  const announceLength = $derived([...announceDraft.trim()].length);

  function savePasscode(e: SubmitEvent): void {
    e.preventDefault();
    if (!passcodeOk) return;
    onpasscode(passcodeDraft.trim());
    passcodeDraft = "";
    editingPasscode = false;
  }

  function postAnnouncement(e: SubmitEvent): void {
    e.preventDefault();
    if (!validAnnouncement(announceDraft)) return;
    if (onannounce(announceDraft)) announceDraft = "";
  }
</script>

<section>
  <div class="flex items-start justify-between gap-4">
    <div class="min-w-0">
      <h1 class="text-2xl font-semibold tracking-tight">People</h1>
      <p class="mt-1 text-sm text-ink-dim">
        {others.length === 0 ? "Nobody else here yet" : `${onlineCount} of ${others.length} connected`}
      </p>
    </div>
    <button
      class="flex shrink-0 items-center gap-1.5 rounded-xl bg-solid-violet px-3.5 py-2 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-40"
      disabled={onlineCount < 2}
      title={onlineCount < 2 ? "Groups need at least 2 other people online" : "Create a group"}
      onclick={onnewgroup}
    >
      <Icon name="groups" size={16} /> New group
    </button>
  </div>

  <div class="mt-5 flex items-center gap-4 rounded-card border border-line bg-surface-1 p-4">
    <span class="chip size-12 text-hue-cyan"><Icon name="wifi" size={24} /></span>
    <span class="min-w-0 flex-1">
      <span class="block text-xs text-ink-dim">Invite people on this network with the room code</span>
      <span class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span class="font-mono text-2xl font-semibold tracking-[0.3em]">{room}</span>
        {#if roomState.locked}
          <span class="flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-hue-rose">
            <Icon name="lock" size={12} /> Locked
          </span>
        {:else if roomState.passcode}
          <span class="flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-hue-amber">
            <Icon name="lock" size={12} /> Passcode
          </span>
        {/if}
        {#if roomState.visible}
          <span
            class="flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-hue-green"
            title="Listed by name for everyone on this network"
          >
            <Icon name="wifi" size={12} /> Listed
          </span>
        {/if}
      </span>
      {#if ownerName}
        <span class="mt-1 flex items-center gap-1 text-xs text-ink-dim">
          <span class="text-hue-amber"><Icon name="crown" size={13} /></span> Room owner: {ownerName}
        </span>
      {/if}
    </span>
    <span class="flex shrink-0 flex-col gap-1.5 sm:flex-row">
      <button
        class="flex items-center justify-center gap-1.5 rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-semibold transition hover:bg-surface-3 {copied ? 'text-hue-green' : ''}"
        onclick={oncopy}
        aria-label={`Copy room code ${room}`}
      >
        <Icon name={copied ? "check" : "copy"} size={14} /> {copied ? "Copied" : "Copy"}
      </button>
      <button
        class="flex items-center justify-center gap-1.5 rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-semibold transition hover:bg-surface-3"
        onclick={oninvite}
      >
        <span class="text-hue-cyan"><Icon name="qr" size={14} /></span> QR code
      </button>
    </span>
  </div>

  {#if isOwner}
    <div class="mt-5 rounded-card border border-line bg-surface-1 p-4" aria-labelledby="room-controls-title">
      <h2 id="room-controls-title" class="flex items-center gap-2 font-semibold">
        <span class="text-hue-amber"><Icon name="crown" size={18} /></span> Room controls
      </h2>
      <p class="mt-1 text-xs text-ink-dim">
        You created this room, so you decide who comes in. People already here can always come back.
      </p>

      <div class="mt-4 flex items-center gap-3">
        <span class="chip size-9 {roomState.locked ? 'text-hue-rose' : 'text-hue-green'}">
          <Icon name={roomState.locked ? "lock" : "unlock"} size={18} />
        </span>
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-semibold" id="lock-label">Lock room</span>
          <span class="block text-xs text-ink-dim">
            {roomState.locked ? "No one new can join." : "Anyone with the code can join."}
          </span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={roomState.locked}
          aria-labelledby="lock-label"
          class="relative h-7 w-12 shrink-0 rounded-full transition {roomState.locked ? 'bg-solid-violet' : 'bg-surface-3'}"
          onclick={() => onlock(!roomState.locked)}
        >
          <span
            class="absolute top-1 left-1 size-5 rounded-full bg-white shadow transition {roomState.locked ? 'translate-x-5' : ''}"
          ></span>
        </button>
      </div>

      <div class="mt-4 border-t border-line pt-4">
        <div class="flex items-center gap-3">
          <span class="chip size-9 text-hue-amber"><Icon name="shield" size={18} /></span>
          <span class="min-w-0 flex-1">
            <span class="block text-sm font-semibold">Passcode</span>
            <span class="block text-xs text-ink-dim">
              {roomState.passcode ? "New people need the passcode to join." : "Off. Ask new people for a passcode too."}
            </span>
          </span>
          {#if roomState.passcode && !editingPasscode}
            <span class="flex shrink-0 gap-1.5">
              <button
                type="button"
                class="rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-semibold transition hover:bg-surface-3"
                onclick={() => (editingPasscode = true)}
              >
                Change
              </button>
              <button
                type="button"
                class="rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-semibold text-hue-rose transition hover:bg-surface-3"
                onclick={() => onpasscode(null)}
              >
                Remove
              </button>
            </span>
          {/if}
        </div>
        {#if !roomState.passcode || editingPasscode}
          <form class="mt-3 flex gap-2" onsubmit={savePasscode}>
            <label class="sr-only" for="room-passcode">New passcode</label>
            <input
              id="room-passcode"
              class="min-w-0 flex-1 rounded-xl border border-line bg-surface-0 px-3 py-2 text-sm transition outline-none placeholder:text-ink-faint focus:border-ink"
              bind:value={passcodeDraft}
              maxlength={PASSCODE_MAX}
              placeholder={`${PASSCODE_MIN}–${PASSCODE_MAX} characters`}
              autocomplete="off"
              spellcheck="false"
            />
            <button
              type="submit"
              class="shrink-0 rounded-xl bg-accent px-3.5 py-2 text-sm font-semibold text-accent-ink transition hover:opacity-90 disabled:opacity-40"
              disabled={!passcodeOk}
            >
              Set
            </button>
            {#if editingPasscode}
              <button
                type="button"
                class="shrink-0 rounded-xl bg-surface-2 px-3 py-2 text-sm font-semibold transition hover:bg-surface-3"
                onclick={() => {
                  editingPasscode = false;
                  passcodeDraft = "";
                }}
              >
                Cancel
              </button>
            {/if}
          </form>
          <p class="mt-1.5 text-[11px] text-ink-faint">Tell people the passcode yourself. It is never shown in the app.</p>
        {/if}
      </div>

      {#if roomState.discovery}
        <div class="mt-4 border-t border-line pt-4">
          <div class="flex items-center gap-3">
            <span class="chip size-9 {roomState.visible ? 'text-hue-green' : 'text-hue-cyan'}"><Icon name="wifi" size={18} /></span>
            <span class="min-w-0 flex-1">
              <span class="block text-sm font-semibold" id="visible-label">Visible on this network</span>
              <span class="block text-xs text-ink-dim">
                {roomState.visible
                  ? "Listed by name. Anyone here can let people who ask to join in."
                  : "Off. Only people with the code can find this room."}
              </span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={roomState.visible}
              aria-labelledby="visible-label"
              class="relative h-7 w-12 shrink-0 rounded-full transition {roomState.visible ? 'bg-solid-violet' : 'bg-surface-3'}"
              onclick={() => onvisible(!roomState.visible)}
            >
              <span
                class="absolute top-1 left-1 size-5 rounded-full bg-white shadow transition {roomState.visible ? 'translate-x-5' : ''}"
              ></span>
            </button>
          </div>
          {#if roomState.visible}
            <form class="mt-3 flex gap-2" onsubmit={saveName}>
              <label class="sr-only" for="room-name">Room name</label>
              <input
                id="room-name"
                class="min-w-0 flex-1 rounded-xl border border-line bg-surface-0 px-3 py-2 text-sm transition outline-none placeholder:text-ink-faint focus:border-ink"
                bind:value={nameDraft}
                maxlength={ROOM_NAME_MAX}
                placeholder={`${selfNick}'s room`}
                autocomplete="off"
                spellcheck="false"
                aria-invalid={!nameOk}
              />
              <button
                type="submit"
                class="shrink-0 rounded-xl bg-accent px-3.5 py-2 text-sm font-semibold text-accent-ink transition hover:opacity-90 disabled:opacity-40"
                disabled={!nameChanged || !nameOk}
              >
                Save
              </button>
            </form>
            <p class="mt-1.5 text-[11px] text-ink-faint">
              People on this network see the name and how many are in the room. They never see the code or who is here.
            </p>
          {/if}
        </div>
      {/if}

      <form class="mt-4 border-t border-line pt-4" onsubmit={postAnnouncement}>
        <div class="flex items-center gap-3">
          <span class="chip size-9 text-hue-blue"><Icon name="megaphone" size={18} /></span>
          <span class="min-w-0 flex-1">
            <label class="block text-sm font-semibold" for="room-announcement">Announcement</label>
            <span class="block text-xs text-ink-dim">Pinned at the top for everyone in the room.</span>
          </span>
        </div>
        {#if announcement}
          <p class="mt-3 rounded-xl bg-surface-2 px-3 py-2 text-sm break-words whitespace-pre-wrap">{announcement.text}</p>
        {/if}
        <textarea
          id="room-announcement"
          class="mt-3 block w-full resize-none rounded-xl border border-line bg-surface-0 px-3 py-2 text-sm transition outline-none placeholder:text-ink-faint focus:border-ink"
          rows="2"
          bind:value={announceDraft}
          maxlength={ANNOUNCEMENT_MAX}
          placeholder={announcement ? "Replace the announcement" : "For example: we start at 10:00 in room B"}
        ></textarea>
        <div class="mt-2 flex items-center justify-between gap-2">
          <span class="text-[11px] text-ink-faint">{announceLength}/{ANNOUNCEMENT_MAX}</span>
          <span class="flex gap-1.5">
            {#if announcement}
              <button
                type="button"
                class="rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-semibold text-hue-rose transition hover:bg-surface-3"
                onclick={onclearannounce}
              >
                Clear
              </button>
            {/if}
            <button
              type="submit"
              class="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink transition hover:opacity-90 disabled:opacity-40"
              disabled={announceLength === 0}
            >
              Post
            </button>
          </span>
        </div>
      </form>
    </div>
  {/if}

  <ul class="mt-5 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface-1">
    {#each others as peer (peer.id)}
      {@const profile = profiles[peer.id]}
      {@const state = channelStates[peer.id] ?? "connecting"}
      <li class="flex items-center gap-3 px-4 py-3">
        <span class="relative">
          <Avatar avatar={profile?.avatar ?? ""} nick={profile?.nick ?? peer.nick} seed={profile?.profileId ?? peer.nick} px={44} />
          <span
            class="absolute right-0 bottom-0 size-3 rounded-full ring-2 ring-surface-1 {state === 'open'
              ? 'bg-hue-green'
              : state === 'failed'
                ? 'bg-hue-rose'
                : 'animate-pulse bg-hue-amber'}"
          ></span>
        </span>
        <span class="min-w-0 flex-1">
          <span class="flex items-center gap-1.5">
            <span class="truncate font-semibold">{profile?.nick ?? peer.nick}</span>
            {#if peer.id === roomState.owner}
              <span class="shrink-0 text-hue-amber" title="Room owner" aria-label="Room owner"><Icon name="crown" size={14} /></span>
            {/if}
          </span>
          <span class="block text-xs {state === 'open' ? 'text-hue-green' : state === 'failed' ? 'text-hue-rose' : 'text-ink-dim'}">
            {state === "open" ? "Connected" : state === "failed" ? "Connection failed, retrying" : "Connecting…"}
          </span>
        </span>
        <button
          class="flex items-center gap-1.5 rounded-xl bg-accent px-3 py-1.5 text-sm font-semibold text-accent-ink transition hover:opacity-90 disabled:opacity-30"
          disabled={!profile || state !== "open"}
          onclick={() => onmessage(peer.id)}
        >
          <Icon name="chats" size={15} /> Message
        </button>
        {#if isOwner}
          <button
            class="grid size-8 shrink-0 place-items-center rounded-xl text-ink-faint transition hover:bg-surface-2 hover:text-hue-rose"
            aria-label={`Remove ${profile?.nick ?? peer.nick} from the room`}
            title="Remove from room"
            onclick={() => onremove(peer.id, profile?.nick ?? peer.nick)}
          >
            <Icon name="user-x" size={17} />
          </button>
        {/if}
      </li>
    {:else}
      <li class="px-6 py-12 text-center">
        <span class="chip mx-auto size-14 rounded-2xl! text-hue-green"><Icon name="people" size={26} /></span>
        <p class="mt-3 font-semibold">It's quiet in here</p>
        <p class="mt-1 text-sm text-ink-dim">Share the room code above. People appear here as they join.</p>
      </li>
    {/each}
  </ul>
  <p class="mt-3 flex items-center gap-1.5 text-xs text-ink-faint">
    <Icon name="lock" size={13} />
    {#if roomState.visible}
      Only people in this room are listed here. The room itself is listed by name on this network.
    {:else}
      Only people in this room are listed. Nothing scans your network.
    {/if}
  </p>
</section>
