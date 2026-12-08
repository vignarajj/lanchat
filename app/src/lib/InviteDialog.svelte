<script lang="ts">
  // Invite dialog (0.5 phase 1). One QR code opens the app with the room code
  // filled in; a second one downloads the server certificate for a device
  // that does not trust the server yet. Both QR codes are generated in the
  // browser: nothing leaves the LAN.
  import { modalFocus } from "./focus.ts";
  import {
    certificateUrl,
    inviteUrl,
    isLoopbackHost,
    lanAddressesUrl,
    parseLanAddresses,
    qrPath,
    withHostname,
  } from "./invite.ts";
  import Icon from "./Icon.svelte";
  import { moveUrl, type MoveSendState } from "./move.ts";

  let { room, origin, serverUrl, onclose, move = null, onclearlocal }: {
    room: string;
    /** Origin of this page; the invite link opens the same app. */
    origin: string;
    /** Signaling URL; the certificate is served from the same host. */
    serverUrl: string;
    onclose: () => void;
    /**
     * History move (0.5 phase 8): the QR code also carries this secret, in
     * the URL fragment, and the dialog follows the move.
     */
    move?: { secret: string; state: MoveSendState | null } | null;
    /** After a move: clear this browser's history. */
    onclearlocal?: () => void;
  } = $props();

  const movePhase = $derived(move?.state?.phase ?? "waiting");

  // On the server machine the page is often https://localhost, which no
  // phone can reach: ask the server for its LAN addresses and use one.
  const loopback = $derived(isLoopbackHost(new URL(origin).hostname));
  let addresses = $state<string[]>([]);
  let address = $state("");
  let lookup = $state<"idle" | "loading" | "done" | "failed">("idle");

  $effect(() => {
    if (!loopback) return;
    lookup = "loading";
    const url = lanAddressesUrl(serverUrl);
    if (!url) {
      lookup = "failed";
      return;
    }
    let cancelled = false;
    fetch(url, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (cancelled) return;
        addresses = parseLanAddresses(body);
        address = addresses[0] ?? "";
        lookup = "done";
      })
      .catch(() => {
        if (!cancelled) lookup = "failed";
      });
    return () => {
      cancelled = true;
    };
  });

  const reachable = $derived(!loopback || address !== "");
  const roomLink = $derived(loopback && address ? withHostname(inviteUrl(origin, room), address) : inviteUrl(origin, room));
  const link = $derived(move ? moveUrl(roomLink, move.secret) : roomLink);
  const linkQr = $derived(qrPath(link));
  const baseCertLink = $derived(certificateUrl(serverUrl));
  const certLink = $derived(
    baseCertLink && loopback && address && isLoopbackHost(new URL(baseCertLink).hostname)
      ? withHostname(baseCertLink, address)
      : baseCertLink,
  );
  const certQr = $derived(certLink ? qrPath(certLink) : null);
  let copied = $state<"" | "link" | "code">("");
  let showSetup = $state(false);

  async function copy(text: string, what: "link" | "code"): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      copied = what;
      setTimeout(() => (copied = ""), 1_600);
    } catch {
      copied = "";
    }
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      onclose();
    }
  }
</script>

<svelte:window onkeydown={keydown} />

{#snippet qr(path: { size: number; d: string }, label: string)}
  <!-- Always dark on white: phone cameras read that most reliably, in any theme. -->
  <svg
    class="mx-auto block w-full max-w-60 rounded-2xl bg-white"
    viewBox={`0 0 ${path.size} ${path.size}`}
    shape-rendering="crispEdges"
    role="img"
    aria-label={label}
  >
    <path d={path.d} fill="#000000" />
  </svg>
{/snippet}

<div
  class="fixed inset-0 z-50 grid animate-fade place-items-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm"
  role="presentation"
  onclick={(event) => {
    if (event.target === event.currentTarget) onclose();
  }}
>
  <div
    class="w-full max-w-sm animate-pop rounded-card border border-line-strong bg-surface-1 p-5 shadow-2xl sm:p-6"
    use:modalFocus
    role="dialog"
    aria-modal="true"
    aria-labelledby="invite-title"
  >
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        {#if move}
          <h2 id="invite-title" class="text-lg font-semibold tracking-tight">Move to another device</h2>
          <p class="mt-1 text-sm text-ink-dim">
            Scan this on the new device and join the room. Your chats go straight to it over this network. Keep this
            open until it finishes.
          </p>
        {:else}
          <h2 id="invite-title" class="text-lg font-semibold tracking-tight">Invite to {room}</h2>
          <p class="mt-1 text-sm text-ink-dim">Scan with a phone camera on this network to open the room.</p>
        {/if}
      </div>
      <button class="rounded-lg p-1.5 text-ink-dim hover:bg-surface-2 hover:text-ink" aria-label="Close" onclick={onclose}>
        <Icon name="x" size={18} />
      </button>
    </div>

    {#if loopback && (lookup === "idle" || lookup === "loading")}
      <p class="mt-5 text-center text-sm text-ink-dim">Finding this computer's network address…</p>
    {:else if !reachable}
      <p class="mt-5 flex items-start gap-2 rounded-2xl border border-hue-amber/30 bg-hue-amber/10 px-3.5 py-3 text-sm" role="alert">
        <span class="text-hue-amber"><Icon name="alert" size={18} /></span>
        This page is open as {new URL(origin).hostname}, which other devices cannot reach, and no network address was
        found. Open LAN Chat with this computer's network address, then invite again.
      </p>
    {:else if showSetup && certQr && certLink}
      <div class="mt-5">
        {@render qr(certQr, "QR code to download the server certificate")}
        <p class="mt-3 text-center font-mono text-xs break-all text-ink-dim">{certLink}</p>
        <ol class="mt-4 list-decimal space-y-1.5 pl-5 text-sm text-ink-dim">
          <li>Scan this on the new device. The browser warns that the connection is not private: continue to download <span class="font-mono">lanchat.crt</span>.</li>
          <li><span class="font-medium text-ink">Android:</span> Settings → Security → Encryption &amp; credentials → Install a certificate → CA certificate, then pick the file.</li>
          <li><span class="font-medium text-ink">iPhone / iPad:</span> allow the profile, install it in Settings → General → VPN &amp; Device Management, then turn on full trust in Settings → General → About → Certificate Trust Settings.</li>
          <li>Reload the room link. It should open with no warning.</li>
        </ol>
        <button
          class="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-surface-2 px-4 py-2.5 text-sm font-medium transition hover:bg-surface-3"
          onclick={() => (showSetup = false)}
        >
          <Icon name="back" size={16} /> Back to the room QR code
        </button>
      </div>
    {:else}
      <div class="mt-5">
        {@render qr(linkQr, move ? "QR code to move your chats to another device" : `QR code for the invite link to room ${room}`)}
        <p class="mt-3 text-center font-mono text-xs break-all text-ink-dim">{link}</p>
        {#if loopback && addresses.length > 1}
          <label class="mt-3 flex items-center justify-center gap-2 text-xs text-ink-dim">
            Network address
            <select
              class="rounded-lg border border-line bg-surface-0 px-2 py-1 font-mono text-xs text-ink"
              bind:value={address}
            >
              {#each addresses as option (option)}<option value={option}>{option}</option>{/each}
            </select>
          </label>
        {/if}
      </div>
      {#if move}
        <div class="mt-4 rounded-2xl border border-line px-3.5 py-3 text-sm" role="status" aria-live="polite">
          {#if movePhase === "waiting"}
            <p class="text-ink-dim">Waiting for the new device… The code works once, for 10 minutes.</p>
          {:else if movePhase === "sending"}
            <p>Sending your chats… {Math.round((move.state?.progress ?? 0) * 100)}%</p>
          {:else if movePhase === "sent"}
            <p>Sent. Waiting for the new device to save it…</p>
          {:else if movePhase === "done"}
            <p class="font-medium text-hue-green">Done: your chats are on the new device.</p>
            <p class="mt-1 text-xs text-ink-dim">
              Use one device at a time. This one keeps its copy; clear it if you no longer need it. File contents stay
              on this device.
            </p>
            {#if onclearlocal}
              <button
                class="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-hue-rose/10 px-4 py-2 text-sm font-medium text-hue-rose transition hover:bg-hue-rose/20"
                onclick={onclearlocal}
              >
                <Icon name="trash" size={15} /> Clear this device's history
              </button>
            {/if}
          {:else if movePhase === "expired"}
            <p class="text-hue-amber">This code has expired. Close this and start again.</p>
          {:else if movePhase === "failed"}
            <p class="text-hue-rose">The move did not finish: {move.state?.error}. Close this and try again.</p>
          {/if}
        </div>
      {/if}
      <div class="mt-4 grid {move ? 'grid-cols-1' : 'grid-cols-2'} gap-2">
        <button
          class="flex items-center justify-center gap-1.5 rounded-xl bg-accent px-3 py-2.5 text-sm font-semibold text-accent-ink transition hover:opacity-90"
          onclick={() => copy(link, "link")}
        >
          <Icon name={copied === "link" ? "check" : "copy"} size={15} /> {copied === "link" ? "Copied" : "Copy link"}
        </button>
        {#if !move}
        <button
          class="flex items-center justify-center gap-1.5 rounded-xl bg-surface-2 px-3 py-2.5 text-sm font-medium transition hover:bg-surface-3"
          onclick={() => copy(room, "code")}
        >
          <Icon name={copied === "code" ? "check" : "copy"} size={15} /> {copied === "code" ? "Copied" : "Copy code"}
        </button>
        {/if}
      </div>
      {#if certQr}
        <button
          class="mt-4 flex w-full items-center gap-3 rounded-2xl border border-line px-3.5 py-3 text-left text-sm transition hover:border-line-strong"
          onclick={() => (showSetup = true)}
        >
          <span class="chip size-9 text-hue-green"><Icon name="shield" size={18} /></span>
          <span class="min-w-0 flex-1">
            <span class="block font-medium">New device?</span>
            <span class="block text-xs text-ink-dim">Install the server certificate first</span>
          </span>
          <Icon name="chevron" size={16} />
        </button>
      {/if}
    {/if}
  </div>
</div>
