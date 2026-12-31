<script lang="ts">
  import type { DeviceInfo } from "./device-identity.ts";
  import { linkTrouble } from "./link-trouble.ts";
  import { PASSCODE_MAX, PASSCODE_MIN, ROOM_NAME_MAX, validPasscode, validRoomName, type PeerInfo } from "@protocol";
  import { untrack } from "svelte";
  import type { ChannelState } from "./peer.ts";
  import type { KnownPerson } from "./known-people.ts";
  import type { RemotePeer } from "./messaging.ts";
  import type { RoomControlsState } from "./session.ts";
  import type { Announcement } from "./room-announce.ts";
  import { validAnnouncement } from "./room-announce.ts";
  import { ANNOUNCEMENT_MAX } from "./wire.ts";
  import Avatar from "./Avatar.svelte";
  import Icon from "./Icon.svelte";
  import { carriesFiles, filesFrom } from "./send-files.ts";
  import { admin } from "./admin.svelte.ts";

  let comparing = $state("");
  let {
    peers,
    selfId,
    selfAvatar = "",
    room,
    channelStates,
    stuckLinks,
    onretrylinks,
    profiles,
    deviceInfo,
    identityProblems,
    onverify,
    onresetdevice,
    offline,
    onmessageoffline,
    copied,
    roomState,
    announcement,
    oncopy,
    oninvite,
    onmessage,
    onsendfiles,
    ondropfiles,
    onnewgroup,
    onlock,
    onpasscode,
    onname,
    onvisible,
    onannounce,
    onclearannounce,
    onremove,
    ondelete,
  }: {
    peers: PeerInfo[];
    selfId: string;
    selfAvatar?: string;
    room: string;
    channelStates: Record<string, ChannelState>;
    stuckLinks: Record<string, true>;
    onretrylinks: () => void;
    profiles: Record<string, RemotePeer>;
    deviceInfo: Record<string, DeviceInfo>;
    identityProblems: Record<string, string>;
    onverify: (id: string, code: string) => Promise<void>;
    onresetdevice: (id: string) => void;
    /** People who have joined this room and are not connected now. */
    offline: KnownPerson[];
    onmessageoffline: (person: KnownPerson) => void;
    copied: boolean;
    roomState: RoomControlsState;
    announcement: Announcement | null;
    oncopy: () => void;
    oninvite: () => void;
    onmessage: (peerId: string) => void;
    onsendfiles: (peerId: string) => void;
    ondropfiles: (peerId: string, files: File[]) => void;
    onnewgroup: () => void;
    onlock: (locked: boolean) => void;
    onpasscode: (passcode: string | null) => void;
    /** Name for the nearby-rooms list; null or blank goes back to the default. */
    onname: (name: string | null) => void;
    onvisible: (visible: boolean) => void;
    onannounce: (text: string) => boolean;
    onclearannounce: () => void;
    onremove: (peerId: string, nick: string) => void;
    ondelete: () => void;
  } = $props();

  const others = $derived(peers.filter((p) => p.id !== selfId));
  const onlineCount = $derived(others.filter((p) => channelStates[p.id] === "open" && profiles[p.id] && !identityProblems[p.id]).length);
  const trouble = $derived(linkTrouble(others.map((p) => p.id), channelStates, stuckLinks));
  const troubleNames = $derived(
    new Intl.ListFormat("en").format(
      (trouble?.ids ?? []).map((id) => profiles[id]?.nick ?? others.find((p) => p.id === id)?.nick ?? "someone"),
    ),
  );
  const isOwner = $derived(roomState.owner !== null && roomState.owner === selfId);
  // On a server with an admin, the room's owner is the admin.
  const ownerWord = $derived(admin.config?.admin ? "Admin" : "Room owner");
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

  let dropOn = $state<string | null>(null);

  function dragOver(event: DragEvent, peerId: string, ready: boolean): void {
    if (!ready || !carriesFiles(event.dataTransfer)) return;
    event.preventDefault();
    dropOn = peerId;
  }

  function drop(event: DragEvent, peerId: string, ready: boolean): void {
    dropOn = null;
    if (!ready || !carriesFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    const files = filesFrom(event.dataTransfer);
    if (files.length > 0) ondropfiles(peerId, files);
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
        {others.length === 0 ? "Nobody else here now" : `${onlineCount} of ${others.length} connected`}{offline.length > 0 ? ` · ${offline.length} offline` : ""}
      </p>
    </div>
    <button
      class="btn btn-primary shrink-0"
      disabled={onlineCount < 1}
      title={onlineCount < 1 ? "Groups need someone else online" : "Create a group"}
      onclick={onnewgroup}
    >
      <Icon name="groups" size={16} /> New group
    </button>
  </div>

  <div class="card mt-5 flex items-center gap-4 bg-surface-1 p-4">
    <span class="chip size-12 max-sm:hidden"><Icon name="wifi" size={24} /></span>
    <span class="min-w-0 flex-1">
      {#if roomState.name}<span class="block truncate text-base font-semibold" title={roomState.name}>{roomState.name}</span>{/if}
      <span class="block text-xs text-ink-dim">Invite people on this network with the room code</span>
      <span class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span class="font-mono text-2xl font-semibold tracking-[0.3em]">{room}</span>
        {#if roomState.locked}
          <span class="tag text-bad">
            <Icon name="lock" size={12} /> Locked
          </span>
        {:else if roomState.passcode}
          <span class="tag text-warn">
            <Icon name="lock" size={12} /> Passcode
          </span>
        {/if}
        {#if roomState.visible}
          <span
            class="tag text-good"
            title="Listed by name for everyone on this network"
          >
            <Icon name="wifi" size={12} /> Listed
          </span>
        {/if}
      </span>
      {#if ownerName}
        <span class="mt-1 flex items-center gap-1 text-xs text-ink-dim">
          <Icon name="crown" size={13} /> {ownerWord}: {ownerName}
        </span>
      {/if}
    </span>
    <span class="flex shrink-0 flex-col gap-1.5 sm:flex-row">
      <button
        class="btn btn-secondary btn-sm {copied ? 'text-good!' : ''}"
        onclick={oncopy}
        aria-label={`Copy room code ${room}`}
      >
        <Icon name={copied ? "check" : "copy"} size={14} /> {copied ? "Copied" : "Copy"}
      </button>
      <button
        class="btn btn-secondary btn-sm"
        onclick={oninvite}
      >
        <Icon name="qr" size={14} /> QR code
      </button>
    </span>
  </div>

  {#if trouble}
    <div class="card mt-5 bg-surface-1 p-4 text-sm" role="status">
      <p class="font-semibold text-warn">
        {trouble.side === "here" ? "No direct link from this device is opening" : `Cannot connect to ${troubleNames}`}
      </p>
      <p class="mt-1 text-ink-dim">
        {trouble.side === "here"
          ? "The cause is most likely on this device. Try these here:"
          : trouble.side === "there"
            ? "Your other links work, so the cause is most likely on their side. Ask them to try these:"
            : "The cause could be on this device or theirs. Try these on both:"}
      </p>
      <ol class="mt-2 list-decimal space-y-1 pl-5">
        <li>Quit the browser completely, then open it again.</li>
        <li>
          Let the browser use the local network. On a Mac, iPhone or iPad: Privacy &amp; Security, then Local Network. On
          Windows: allow it through the firewall on private networks.
        </li>
        <li>Turn off any VPN and use the same Wi-Fi. Guest Wi-Fi often keeps devices apart.</li>
      </ol>
      <div class="mt-3 flex flex-wrap items-center gap-2">
        <button class="btn btn-secondary btn-sm" onclick={onretrylinks}>Retry connection</button>
        <span class="text-xs text-ink-dim">LAN Chat also retries automatically.</span>
      </div>
    </div>
  {/if}

  <ul class="card mt-5 divide-y divide-line overflow-hidden bg-surface-1">
    <li class="flex items-center gap-3 px-4 py-3">
      <span class="relative">
        <Avatar avatar={selfAvatar} nick={selfNick} px={44} />
        <span class="absolute right-0 bottom-0 size-3 rounded-full bg-good ring-2 ring-surface-1"></span>
      </span>
      <span class="min-w-0 flex-1">
        <span class="flex items-center gap-1.5">
          <span class="truncate font-semibold">{selfNick}</span>
          <span class="shrink-0 text-xs text-ink-dim">(you)</span>
          {#if isOwner}
            <span class="shrink-0 text-ink-dim" title={ownerWord} aria-label={ownerWord}><Icon name="crown" size={14} /></span>
          {/if}
        </span>
        <span class="block text-xs text-ink-dim">{isOwner ? ownerWord : "This device"}</span>
      </span>
    </li>
    {#each others as peer (peer.id)}
      {@const profile = profiles[peer.id]}
      {@const state = channelStates[peer.id] ?? "connecting"}
      {@const device = deviceInfo[peer.id]}
      {@const problem = identityProblems[peer.id]}
      {@const ready = !!profile && state === "open" && !problem}
      {@const stuck = !!trouble?.ids.includes(peer.id)}
      <li
        class="flex items-center gap-3 px-4 py-3 max-sm:gap-2 max-sm:px-3 {dropOn === peer.id ? 'bg-surface-2' : ''}"
        ondragover={(event) => dragOver(event, peer.id, ready)}
        ondragleave={() => (dropOn = null)}
        ondrop={(event) => drop(event, peer.id, ready)}
      >
        <span class="relative">
          <Avatar avatar={profile?.avatar ?? ""} nick={profile?.nick ?? peer.nick} px={44} />
          <span
            class="absolute right-0 bottom-0 size-3 rounded-full ring-2 ring-surface-1 {state === 'open'
              ? 'bg-good'
              : state === 'failed'
                ? 'bg-bad'
                : 'animate-pulse bg-warn'}"
          ></span>
        </span>
        <span class="min-w-0 flex-1">
          <span class="flex items-center gap-1.5">
            <span class="truncate font-semibold">{profile?.nick ?? peer.nick}</span>
            {#if peer.id === roomState.owner}
              <span class="shrink-0 text-ink-dim" title={ownerWord} aria-label={ownerWord}><Icon name="crown" size={14} /></span>
            {/if}
          </span>
          <span class="block text-xs {problem ? 'text-warn' : state === 'open' ? 'text-good' : stuck || state === 'unstable' ? 'text-warn' : state === 'failed' ? 'text-bad' : 'text-ink-dim'}">
            {problem ? "Verification failed" : state === "open" && !ready ? "Checking device…" : state === "open" ? "Connected" : state === "unstable" ? "Not answering, waiting…" : stuck ? "Cannot connect yet, still trying" : state === "failed" ? "Connection failed, retrying" : "Connecting…"}
          </span>
          {#if device?.code && state === "open" && !problem}
            <button class="flex min-h-8 items-center gap-1 text-xs font-semibold underline underline-offset-2"
              aria-expanded={comparing === peer.id} onclick={() => comparing = comparing === peer.id ? "" : peer.id}>
              <Icon name="shield" size={13} /> {device.verified ? "Device verified" : "Verify device"}
            </button>
          {/if}
        </span>
        <button
          class="btn btn-primary btn-sm max-sm:size-11 max-sm:px-0"
          disabled={!ready}
          onclick={() => onsendfiles(peer.id)}
          aria-label={`Send files to ${profile?.nick ?? peer.nick}`}
          title="Send files"
        >
          <Icon name="paperclip" size={15} /> <span class="max-sm:hidden">Send files</span>
        </button>
        <button
          class="btn btn-secondary btn-sm max-sm:size-11 max-sm:px-0"
          disabled={!ready}
          onclick={() => onmessage(peer.id)}
          aria-label={`Message ${profile?.nick ?? peer.nick}`}
          title="Message"
        >
          <Icon name="chats" size={15} /> <span class="max-sm:hidden">Message</span>
        </button>
        {#if isOwner}
          <button
            class="icon-btn icon-btn-danger size-8"
            aria-label={`Remove ${profile?.nick ?? peer.nick} from the room`}
            title="Remove from room"
            onclick={() => onremove(peer.id, profile?.nick ?? peer.nick)}
          >
            <Icon name="user-x" size={17} />
          </button>
        {/if}
      </li>
      {#if problem}
        <li class="space-y-2 bg-surface-2 p-4 text-sm text-warn">
          <p>{problem}</p>
          {#if device?.previousKey && state === "open"}
            <button class="btn btn-secondary btn-sm" aria-expanded={comparing === peer.id}
              onclick={() => comparing = comparing === peer.id ? "" : peer.id}>Review device change</button>
          {/if}
        </li>
      {/if}
      {#if device?.code && state === "open" && comparing === peer.id && (!problem || device.previousKey)}
        <li class="space-y-3 bg-surface-2 p-4 text-sm">
          <p>Ask {profile?.nick ?? peer.nick} to open People and select your device. Compare all eight groups in person or on a trusted call.</p>
          <p class="font-mono text-base font-semibold tracking-wide select-all">{device.code}</p>
          <p class="text-xs text-ink-dim">If any group differs, stop. Do not send the code through this chat.</p>
          <div class="flex flex-wrap gap-2">
            {#if !device.verified}
              <button class="btn btn-primary btn-sm" onclick={async () => { await onverify(peer.id, device.code); comparing = ""; }}>{device.previousKey ? "Codes match, trust new device" : "Codes match"}</button>
            {:else}
              <button class="btn btn-secondary btn-sm" onclick={() => onresetdevice(peer.id)}>Forget verification</button>
            {/if}
            <button class="btn btn-secondary btn-sm" onclick={() => comparing = ""}>Close</button>
          </div>
        </li>
      {/if}
    {/each}
    {#each offline as person (person.profileId)}
      <li class="flex items-center gap-3 px-4 py-3 max-sm:gap-2 max-sm:px-3">
        <span class="relative">
          <Avatar avatar={person.avatar} nick={person.nick} px={44} />
          <span class="absolute right-0 bottom-0 size-3 rounded-full bg-warn ring-2 ring-surface-1"></span>
        </span>
        <span class="min-w-0 flex-1">
          <span class="block truncate font-semibold">{person.nick}</span>
          <span class="block text-xs text-ink-dim">Offline</span>
        </span>
        <button
          class="btn btn-secondary btn-sm max-sm:size-11 max-sm:px-0"
          onclick={() => onmessageoffline(person)}
          aria-label={`Message ${person.nick}`}
          title="Message"
        >
          <Icon name="chats" size={15} /> <span class="max-sm:hidden">Message</span>
        </button>
      </li>
    {/each}
    {#if others.length === 0 && offline.length === 0}
      <li class="px-6 py-12 text-center">
        <span class="chip mx-auto size-14 rounded-2xl!"><Icon name="people" size={26} /></span>
        <p class="mt-3 font-semibold">It's quiet in here</p>
        <p class="mt-1 text-sm text-ink-dim">Share the room code above. People appear here as they join.</p>
      </li>
    {/if}
  </ul>
  <p class="mt-3 flex items-center gap-1.5 text-xs text-ink-faint">
    <Icon name="lock" size={13} />
    {#if roomState.visible}
      Only people in this room are listed here. The room itself is listed by name on this network.
    {:else}
      Only people in this room are listed. Nothing scans your network.
    {/if}
  </p>

  {#if isOwner}
    <div class="card mt-5 bg-surface-1 p-4" aria-labelledby="room-controls-title">
      <h2 id="room-controls-title" class="flex items-center gap-2 font-semibold">
        <Icon name="crown" size={18} /> Room controls
      </h2>
      <p class="mt-1 text-xs text-ink-dim">
        You're the {ownerWord.toLowerCase()}, so you decide who comes in. People already here can always come back.
      </p>

      <div class="mt-4 flex items-center gap-3">
        <span class="chip size-9 {roomState.locked ? 'text-bad' : ''}">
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
          class="switch"
          onclick={() => onlock(!roomState.locked)}
        ></button>
      </div>

      <div class="mt-4 border-t border-line pt-4">
        <div class="flex items-center gap-3">
          <span class="chip size-9"><Icon name="shield" size={18} /></span>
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
                class="btn btn-secondary btn-sm"
                onclick={() => (editingPasscode = true)}
              >
                Change
              </button>
              <button
                type="button"
                class="btn btn-danger-quiet btn-sm"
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
              class="field min-w-0 flex-1 text-sm"
              bind:value={passcodeDraft}
              maxlength={PASSCODE_MAX}
              placeholder={`${PASSCODE_MIN}–${PASSCODE_MAX} characters`}
              autocomplete="off"
              spellcheck="false"
            />
            <button
              type="submit"
              class="btn btn-primary shrink-0"
              disabled={!passcodeOk}
            >
              Set
            </button>
            {#if editingPasscode}
              <button
                type="button"
                class="btn btn-secondary shrink-0"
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
            <span class="chip size-9 {roomState.visible ? 'text-good' : ''}"><Icon name="wifi" size={18} /></span>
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
              class="switch"
              onclick={() => onvisible(!roomState.visible)}
            ></button>
          </div>
          {#if roomState.visible}
            <form class="mt-3 flex gap-2" onsubmit={saveName}>
              <label class="sr-only" for="room-name">Room name</label>
              <input
                id="room-name"
                class="field min-w-0 flex-1 text-sm"
                bind:value={nameDraft}
                maxlength={ROOM_NAME_MAX}
                placeholder={`${selfNick}'s room`}
                autocomplete="off"
                spellcheck="false"
                aria-invalid={!nameOk}
              />
              <button
                type="submit"
                class="btn btn-primary shrink-0"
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
          <span class="chip size-9"><Icon name="megaphone" size={18} /></span>
          <span class="min-w-0 flex-1">
            <label class="block text-sm font-semibold" for="room-announcement">Announcement</label>
            <span class="block text-xs text-ink-dim">Pinned at the top for everyone in the room.</span>
          </span>
        </div>
        {#if announcement}
          <p class="mt-3 rounded-control bg-surface-2 px-3 py-2 text-sm break-words whitespace-pre-wrap">{announcement.text}</p>
        {/if}
        <textarea
          id="room-announcement"
          class="field mt-3 block resize-none text-sm"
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
                class="btn btn-danger-quiet btn-sm"
                onclick={onclearannounce}
              >
                Clear
              </button>
            {/if}
            <button
              type="submit"
              class="btn btn-primary btn-sm"
              disabled={announceLength === 0}
            >
              Post
            </button>
          </span>
        </div>
      </form>

      <div class="mt-4 flex items-center justify-between gap-3 border-t border-line pt-4">
        <p class="text-xs text-ink-dim">Ends the room for everyone.</p>
        <button type="button" class="btn btn-danger-quiet shrink-0" onclick={ondelete}>
          <Icon name="trash" size={15} /> Delete room
        </button>
      </div>
    </div>
  {/if}
</section>
