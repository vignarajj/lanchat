<script lang="ts">
  // Phase 1 app shell (plan §9 1.1/1.3): responsive nav frame, join flow with
  // real signaling states, roster with live channel states. Chat surfaces
  // arrive in Phase 2 — the panels are placeholders by design.
  import { SignalingClient, RECONNECT_WINDOW_MS, type SignalingState } from "./lib/signaling.ts";
  import { PeerPair, type ChannelState } from "./lib/peer.ts";
  import { PROTOCOL_VERSION, type PeerInfo } from "@protocol";
  import JoinCard from "./lib/JoinCard.svelte";

  const signaling = new SignalingClient();

  let tab = $state<"chats" | "groups" | "people">("chats");
  let phase = $state<SignalingState>("connecting");
  let stateDetail = $state("");
  let self = $state<{ id: string; nick: string } | null>(null);
  let room = $state("");
  let peers = $state<PeerInfo[]>([]);
  let channelStates = $state<Record<string, ChannelState>>({});
  let error = $state<{ code: string; message: string } | null>(null);
  let taken = $state("");
  let log = $state<string[]>([]);

  const pairs = new Map<string, PeerPair>();

  signaling.onState = (s, detail) => {
    phase = s;
    stateDetail = detail ?? "";
  };
  signaling.onJoined = (msg) => {
    self = { id: msg.id, nick: msg.nick };
    room = msg.room;
    peers = msg.peers;
    error = null;
    syncPairs(msg.peers);
  };
  signaling.onPeers = (msg) => {
    if (phase !== "online") return;
    peers = msg.peers;
    syncPairs(msg.peers);
  };
  signaling.onRelay = (msg) => {
    const pair = pairs.get(msg.from.id);
    const kind = msg.kind;
    const payload = msg.payload;
    if (kind === "sdp") {
      void pair?.handleDescription(payload);
    } else if (kind === "ice") {
      void pair?.handleCandidate(payload);
    }
  };
  signaling.onError = (code, message) => {
    error = { code, message };
  };
  signaling.onTaken = (message) => {
    taken = message;
    phase = "dead";
    stateDetail = message;
  };

  function syncPairs(roster: PeerInfo[]): void {
    if (!self) return;
    // Drop peers that left the roster.
    for (const id of [...pairs.keys()]) {
      if (!roster.some((p) => p.id === id)) {
        pairs.get(id)?.dispose();
        pairs.delete(id);
        delete channelStates[id];
      }
    }
    // Creator starts the channel to newcomers (perfect negotiation keeps
    // simultaneous offers safe either way — plan §9 1.3).
    for (const peer of roster) {
      if (peer.id === self.id || pairs.has(peer.id)) continue;
      const pair = new PeerPair(signaling, peer.id, self.id, {
        onChannelState: (id, cs) => {
          channelStates = { ...channelStates, [id]: cs };
          log = [`channel ${cs} → ${id}`, ...log].slice(0, 12);
        },
        onLog: (line) => {
          log = [line, ...log].slice(0, 12);
        },
      });
      pairs.set(peer.id, pair);
      // The impolite (higher-id) side opens the DataChannel; the polite side
      // receives it via ondatachannel once negotiation completes.
      if (self.id > peer.id) pair.offer();
    }
  }

  function join(url: string, roomCode: string, nick: string): void {
    error = null;
    log = [];
    signaling.connect(url, roomCode, nick);
  }

  function leave(): void {
    signaling.stop();
    for (const pair of pairs.values()) pair.dispose();
    pairs.clear();
    peers = [];
    channelStates = {};
    self = null;
    room = "";
    phase = "connecting";
  }

  const stateLabel: Record<SignalingState, string> = {
    connecting: "connecting",
    online: "online",
    reconnecting: "reconnecting…",
    dead: "room lost",
  };
</script>

<div class="mx-auto flex min-h-dvh w-full max-w-3xl flex-col px-4 pb-8">
  <header class="flex items-center gap-3 py-4">
    <div class="grid size-9 place-items-center rounded-xl bg-accent font-bold text-accent-ink">L</div>
    <div class="flex-1">
      <div class="font-semibold">LAN Chat</div>
      <div class="text-xs text-ink-dim">
        phase 1 · protocol v{PROTOCOL_VERSION} · reconnect window {RECONNECT_WINDOW_MS / 1000}s
      </div>
    </div>
    {#if self}
      <span class="rounded-full bg-surface-2 px-3 py-1 text-xs text-good">
        {stateLabel[phase]} · {self.nick}#{self.id}@{room}
      </span>
      <button class="rounded-lg bg-surface-2 px-3 py-1.5 text-sm hover:bg-line" onclick={leave}>Leave</button>
    {/if}
  </header>

  <nav class="flex gap-1 rounded-xl bg-surface-1 p-1 text-sm" hidden={!self}>
    {#each ["chats", "groups", "people"] as t}
      <button
        class="flex-1 rounded-lg px-3 py-2 {tab === t ? 'bg-accent font-semibold text-accent-ink' : 'text-ink-dim hover:bg-surface-2'}"
        onclick={() => (tab = t as typeof tab)}>{t[0]!.toUpperCase() + t.slice(1)}</button
      >
    {/each}
  </nav>

  {#if !self}
    <JoinCard {phase} {stateDetail} {error} {taken} onjoin={join} />
  {:else}
    <main class="mt-4 flex-1">
      {#if tab === "people"}
        <section class="rounded-card bg-surface-1 p-4">
          <h2 class="mb-3 text-sm font-semibold text-ink-dim">People in room {room}</h2>
          <ul class="space-y-2">
            {#each peers as p (p.id)}
              <li class="flex items-center justify-between rounded-lg bg-surface-2 px-3 py-2">
                <span>
                  {p.nick}
                  {#if p.id === self?.id}<span class="text-ink-dim"> (you)</span>{/if}
                  <span class="ml-2 text-xs text-ink-dim">{p.id}</span>
                </span>
                {#if p.id === self?.id}
                  <span class="text-xs text-good">self</span>
                {:else}
                  <span
                    class="text-xs {channelStates[p.id] === 'open' ? 'text-good' : channelStates[p.id] === 'failed' ? 'text-bad' : 'text-warn'}"
                    >channel: {channelStates[p.id] ?? "connecting"}</span
                  >
                {/if}
              </li>
            {/each}
          </ul>
        </section>
      {:else}
        <section class="rounded-card bg-surface-1 p-4 text-ink-dim">
          {tab === "chats"
            ? "Direct messages arrive with Phase 2 (durable history, delivery, export)."
            : "Groups arrive with Phase 4 (creator-hosted relay for ≤5 peers)."}
        </section>
      {/if}
    </main>
    {#if log.length}
      <aside class="mt-4 rounded-card bg-surface-1 p-3 text-xs text-ink-dim">
        {#each log as line}
          <div>{line}</div>
        {/each}
      </aside>
    {/if}
  {/if}
</div>
