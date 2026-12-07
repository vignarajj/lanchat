<script lang="ts">
  // Join flow with the plan §9 1.3 contract visible: every signaling state,
  // every server error code, and the room-lost/manual-retry UX are surfaced.
  import { untrack } from "svelte";
  import { defaultSignalingUrl, type SignalingState } from "./signaling.ts";

  let url = $state(
    defaultSignalingUrl(typeof location !== "undefined" ? location : null, import.meta.env.DEV),
  );
  let code = $state("");

  let { phase, stateDetail, error, taken, initialNick, onjoin }: {
    phase: SignalingState;
    stateDetail: string;
    error: { code: string; message: string } | null;
    taken: string;
    initialNick: string;
    onjoin: (url: string, room: string, nick: string) => void;
  } = $props();

  let nick = $state(untrack(() => initialNick) || `op${Math.floor(Math.random() * 90) + 10}`);

  const ERROR_TEXT: Record<string, string> = {
    "version-mismatch": "App and server speak different protocol versions — reload this page.",
    "room-full": "That room already has 5 people. Open a new room or wait.",
    "room-capacity": "Server has no free rooms — try again later.",
    "bad-code": "Room codes are exactly 6 letters/digits.",
    throttled: "Slow down — the server limited this connection.",
    "session-taken": "Another tab took this seat.",
  };

  const stateHint: Record<SignalingState, string> = {
    idle: "",
    connecting: "Connecting to signaling…",
    online: "Signaling online",
    reconnecting: "Signaling dropped — retrying within the 30s window…",
    dead: "Room lost — the server was unreachable for 30s. Manual retry re-arms it.",
  };

  function submit(e: SubmitEvent): void {
    e.preventDefault();
    const c = code.trim().toUpperCase();
    if (c.length !== 6 || nick.trim().length === 0) return;
    taken = "";
    onjoin(url.trim(), c, nick.trim());
  }
</script>

<form class="mt-6 space-y-4 rounded-card bg-surface-1 p-6" onsubmit={submit}>
  <h1 class="text-lg font-semibold">Join a room</h1>

  <div class="grid gap-2">
    <label class="text-xs text-ink-dim" for="url">Signaling server</label>
    <input
      id="url"
      class="rounded-lg bg-surface-2 px-3 py-2 outline-none focus:ring-2 focus:ring-accent"
      bind:value={url}
      spellcheck="false"
    />
  </div>

  <div class="grid grid-cols-2 gap-3">
    <div class="grid min-w-0 gap-2">
      <label class="text-xs text-ink-dim" for="code">Room code (6 chars)</label>
      <input
        id="code"
        class="w-full min-w-0 rounded-lg bg-surface-2 px-3 py-2 font-mono uppercase tracking-widest outline-none focus:ring-2 focus:ring-accent"
        bind:value={code}
        maxlength="6"
        placeholder="AB12CD"
        spellcheck="false"
      />
    </div>
    <div class="grid min-w-0 gap-2">
      <label class="text-xs text-ink-dim" for="nick">Nickname</label>
      <input
        id="nick"
        class="w-full min-w-0 rounded-lg bg-surface-2 px-3 py-2 outline-none focus:ring-2 focus:ring-accent"
        bind:value={nick}
        maxlength="32"
      />
    </div>
  </div>

  <button
    type="submit"
    disabled={phase === "reconnecting"}
    class="w-full rounded-xl bg-accent px-4 py-2.5 font-semibold text-accent-ink disabled:opacity-50"
  >
    {phase === "reconnecting" ? "Reconnecting…" : phase === "connecting" ? "Connecting…" : "Create / Join"}
  </button>

  {#if stateHint[phase]}
    <p class="text-xs {phase === 'online' ? 'text-good' : phase === 'dead' ? 'text-bad' : 'text-warn'}">
      {stateHint[phase]}{stateDetail ? ` · ${stateDetail}` : ""}
    </p>
  {/if}

  {#if taken}
    <p class="rounded-lg bg-surface-2 px-3 py-2 text-xs text-warn">{taken}</p>
  {/if}

  {#if error}
    <p class="rounded-lg bg-surface-2 px-3 py-2 text-xs text-bad">
      {ERROR_TEXT[error.code] ?? error.message} <span class="text-ink-dim">({error.code})</span>
    </p>
  {/if}
</form>
