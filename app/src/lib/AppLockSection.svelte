<script lang="ts">
  // Settings for the app lock.
  import { LOCK_MINUTES, loadLockMinutes, saveLockMinutes } from "./app-lock.ts";
  import Icon from "./Icon.svelte";
  import PassphraseDialog from "./PassphraseDialog.svelte";
  import { LOCK_ACCOUNT } from "./passphrase.ts";

  let { enabled, onchange, onlock }: {
    enabled: boolean;
    /** `next` null turns the lock off. Throws a message for the person. */
    onchange: (current: string | null, next: string | null) => Promise<void>;
    onlock: () => void;
  } = $props();

  let asking = $state<"on" | "change" | "off" | null>(null);
  let minutes = $state(loadLockMinutes());

  async function submit(passphrase: string, current: string): Promise<void> {
    if (asking === "off") await onchange(passphrase, null);
    else await onchange(asking === "change" ? current : null, passphrase);
    asking = null;
  }
  const label = (value: number): string => (value === 0 ? "Only when I lock it" : value === 60 ? "After 1 hour" : `After ${value} minute${value === 1 ? "" : "s"}`);
</script>

<div>
  <h2 class="section-title">App lock</h2>
  <div class="card space-y-3 bg-surface-1 p-4">
    <div class="flex items-center gap-3">
      <span class="chip size-10"><Icon name="lock" size={19} /></span>
      <span class="min-w-0 flex-1">
        <span class="block text-sm font-medium" id="lock-label">Ask for a passphrase</span>
        <span class="block text-xs text-ink-dim">
          {enabled
            ? "Your chats, files and notes open only with the passphrase. You are offline while the app is locked."
            : "Off. Anyone who can use this browser can read your chats."}
        </span>
      </span>
      <button type="button" role="switch" aria-checked={enabled} aria-labelledby="lock-label" class="switch" onclick={() => (asking = enabled ? "off" : "on")}></button>
    </div>
    {#if enabled}
      <label class="flex flex-wrap items-center justify-between gap-2 text-sm">Lock when not used
        <select class="field min-h-9 py-1" value={String(minutes)} onchange={(event) => { minutes = Number(event.currentTarget.value); saveLockMinutes(minutes); }}>
          {#each LOCK_MINUTES as value (value)}<option value={String(value)}>{label(value)}</option>{/each}
        </select>
      </label>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="btn btn-secondary btn-sm" onclick={onlock}><Icon name="lock" size={14} /> Lock now</button>
        <button type="button" class="btn btn-secondary btn-sm" onclick={() => (asking = "change")}>Change passphrase</button>
      </div>
    {/if}
  </div>
</div>

{#if asking}
  {#key asking}
    <PassphraseDialog
      account={LOCK_ACCOUNT}
      title={asking === "off" ? "Turn off the app lock?" : asking === "change" ? "Change the passphrase" : "Set a passphrase"}
      body={asking === "off"
        ? "Enter the passphrase. Afterwards anyone who can use this browser can read your chats."
        : "It cannot be recovered. If you forget it, the chats in this browser are lost, so keep a backup."}
      create={asking !== "off"}
      needCurrent={asking === "change"}
      confirmLabel={asking === "off" ? "Turn off" : asking === "change" ? "Change" : "Turn on"}
      onsubmit={submit}
      oncancel={() => (asking = null)}
    />
  {/key}
{/if}
