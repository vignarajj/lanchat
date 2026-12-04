<script lang="ts">
  import type { PeerInfo } from "@protocol";
  import type { ChannelState } from "./peer.ts";
  import type { RemotePeer } from "./messaging.ts";
  import Avatar from "./Avatar.svelte";

  let { peers, selfId, channelStates, profiles, onmessage, onnewgroup }: {
    peers: PeerInfo[];
    selfId: string;
    channelStates: Record<string, ChannelState>;
    profiles: Record<string, RemotePeer>;
    onmessage: (peerId: string) => void;
    onnewgroup: () => void;
  } = $props();

  const others = $derived(peers.filter((p) => p.id !== selfId));
</script>

<section class="p-4">
  <div class="flex items-center justify-between">
    <h2 class="text-sm font-semibold text-ink-dim">People in this room</h2>
    <button
      class="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink"
      onclick={onnewgroup}
    >
      New group
    </button>
  </div>
  <p class="mt-1 text-xs text-ink-dim">
    Room peers only — no LAN scanning. A peer is online when its direct channel is open.
  </p>
  <ul class="mt-4 space-y-2">
    {#each others as peer (peer.id)}
      {@const profile = profiles[peer.id]}
      {@const state = channelStates[peer.id] ?? "connecting"}
      <li class="flex items-center gap-3 rounded-xl bg-surface-1 px-3 py-2.5">
        <Avatar avatar={profile?.avatar ?? ""} nick={profile?.nick ?? peer.nick} px={40} />
        <span class="min-w-0 flex-1">
          <span class="block truncate font-semibold">{profile?.nick ?? peer.nick}</span>
          <span class="block text-xs {state === 'open' ? 'text-good' : state === 'failed' ? 'text-bad' : 'text-warn'}">
            {state === "open" ? "online" : state === "failed" ? "connection failed" : "connecting…"}
          </span>
        </span>
        <button
          class="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink disabled:opacity-40"
          disabled={!profile || state !== "open"}
          onclick={() => onmessage(peer.id)}
        >
          Message
        </button>
      </li>
    {:else}
      <li class="rounded-xl bg-surface-1 px-4 py-8 text-center text-sm text-ink-dim">
        Nobody else is in this room yet. Share the room code.
      </li>
    {/each}
  </ul>
</section>