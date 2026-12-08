<script lang="ts">
  import type { PeerInfo } from "@protocol";
  import type { ChannelState } from "./peer.ts";
  import type { RemotePeer } from "./messaging.ts";
  import Avatar from "./Avatar.svelte";
  import Icon from "./Icon.svelte";

  let { peers, selfId, room, channelStates, profiles, copied, oncopy, oninvite, onmessage, onnewgroup }: {
    peers: PeerInfo[];
    selfId: string;
    room: string;
    channelStates: Record<string, ChannelState>;
    profiles: Record<string, RemotePeer>;
    copied: boolean;
    oncopy: () => void;
    oninvite: () => void;
    onmessage: (peerId: string) => void;
    onnewgroup: () => void;
  } = $props();

  const others = $derived(peers.filter((p) => p.id !== selfId));
  const onlineCount = $derived(others.filter((p) => channelStates[p.id] === "open").length);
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
      <span class="mt-0.5 block font-mono text-2xl font-semibold tracking-[0.3em]">{room}</span>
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
          <span class="block truncate font-semibold">{profile?.nick ?? peer.nick}</span>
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
    <Icon name="lock" size={13} /> Only people in this room are listed. Nothing scans your network.
  </p>
</section>
