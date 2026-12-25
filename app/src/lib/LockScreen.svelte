<script lang="ts">
  // All there is to see until the passphrase is given. Nothing behind it has been opened.
  import { brand } from "./brand.svelte.ts";
  import Icon from "./Icon.svelte";
  import Logo from "./Logo.svelte";
  import { LOCK_ACCOUNT } from "./passphrase.ts";

  let { onunlock, onerase }: {
    /** Null while the app is on its way to locking. */
    onunlock: ((passphrase: string) => Promise<boolean>) | null;
    onerase: () => Promise<void>;
  } = $props();

  let passphrase = $state("");
  let busy = $state(false);
  let problem = $state("");
  let forgot = $state(false);
  let field = $state<HTMLInputElement | null>(null);

  $effect(() => field?.focus());

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy || !onunlock || !passphrase) return;
    busy = true;
    problem = "";
    try {
      if (!(await onunlock(passphrase))) problem = "That passphrase is not right.";
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    } finally {
      passphrase = "";
      busy = false;
      field?.focus();
    }
  }

  async function erase(): Promise<void> {
    busy = true;
    try {
      await onerase();
    } catch {
      problem = "Could not erase the chats. Close the app's other tabs and try again.";
      busy = false;
    }
  }
</script>

<main class="grid flex-1 place-items-center overflow-y-auto p-6" aria-label="Locked">
  <div class="card w-full max-w-sm bg-surface-1 p-6 text-center">
    <div class="flex justify-center"><Logo px={48} /></div>
    <h1 class="mt-3 text-xl font-semibold tracking-tight">{brand.name} is locked</h1>
    {#if onunlock}
      <form class="mt-4 space-y-3 text-left" onsubmit={submit}>
        <!-- The same name as in the app lock's dialog; see PassphraseDialog. -->
        <input class="sr-only" type="text" name="username" autocomplete="username" value={LOCK_ACCOUNT} readonly tabindex="-1" aria-hidden="true" />
        <label class="block text-xs font-medium text-ink-dim" for="unlock-passphrase">Passphrase</label>
        <input bind:this={field} id="unlock-passphrase" class="field w-full" type="password" autocomplete="current-password" bind:value={passphrase} disabled={busy} />
        {#if problem}<p class="text-sm text-bad" role="alert">{problem}</p>{/if}
        <button type="submit" class="btn btn-primary w-full" disabled={busy || !passphrase}>
          <Icon name="lock" size={16} /> {busy ? "Checking…" : "Unlock"}
        </button>
      </form>
      {#if forgot}
        <p class="mt-4 text-sm text-ink-dim">Nobody can recover it. You can erase the chats, files and notes in this browser and start again. People you have verified will need to compare codes with you again.</p>
        <div class="mt-3 grid grid-cols-2 gap-2">
          <button type="button" class="btn btn-secondary" disabled={busy} onclick={() => (forgot = false)}>Keep them</button>
          <button type="button" class="btn btn-danger" disabled={busy} onclick={erase}>Erase chats</button>
        </div>
      {:else}
        <button type="button" class="btn btn-ghost btn-sm mt-3" onclick={() => (forgot = true)}>Forgot it?</button>
      {/if}
    {/if}
  </div>
</main>
