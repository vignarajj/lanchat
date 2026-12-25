<script lang="ts">
  // Asks for a passphrase: a new one (typed twice) or an existing one. `onsubmit` may
  // return a message to show, for a passphrase that turned out wrong.
  import { modalFocus } from "./focus.ts";
  import Icon from "./Icon.svelte";
  import { passphraseProblem } from "./passphrase.ts";

  let { title, body, account, create = false, needCurrent = false, confirmLabel, plainLabel = "", onsubmit, onplain, oncancel }: {
    title: string;
    body: string;
    /** What a password manager files it under, so an export's passphrase never replaces the app lock's. */
    account: string;
    /** Choosing a new passphrase, so it is typed twice. */
    create?: boolean;
    /** Also ask for the passphrase in use now. */
    needCurrent?: boolean;
    confirmLabel: string;
    /** A second way on, without a passphrase. */
    plainLabel?: string;
    onsubmit: (passphrase: string, current: string) => Promise<string | void>;
    onplain?: () => void;
    oncancel: () => void;
  } = $props();

  let current = $state("");
  let passphrase = $state("");
  let again = $state("");
  let shown = $state(false);
  let busy = $state(false);
  let problem = $state("");

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    problem = create ? passphraseProblem(passphrase, again) : passphrase ? "" : "Enter the passphrase.";
    if (problem) return;
    busy = true;
    try {
      problem = (await onsubmit(passphrase, current)) ?? "";
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:window onkeydown={(event) => { if (event.key === "Escape" && !busy) { event.preventDefault(); oncancel(); } }} />

<div class="scrim grid animate-fade place-items-center overflow-y-auto p-4" role="presentation">
  <div class="dialog w-full max-w-sm animate-pop p-6" use:modalFocus role="dialog" aria-modal="true" aria-labelledby="pass-title" aria-describedby="pass-body">
  <form onsubmit={submit}>
    <!-- A password manager needs a user name to save under; Safari stops to ask for one otherwise. -->
    <input class="sr-only" type="text" name="username" autocomplete="username" value={account} readonly tabindex="-1" aria-hidden="true" />
    <span class="chip size-11 text-info"><Icon name="lock" size={22} /></span>
    <h2 id="pass-title" class="mt-4 text-lg font-semibold tracking-tight">{title}</h2>
    <p id="pass-body" class="mt-1.5 text-sm text-ink-dim">{body}</p>
    <div class="mt-4 space-y-3">
      {#if needCurrent}
        <label class="block text-xs font-medium text-ink-dim">Current passphrase
          <input class="field mt-1 w-full" type={shown ? "text" : "password"} autocomplete="current-password" bind:value={current} />
        </label>
      {/if}
      <label class="block text-xs font-medium text-ink-dim">{needCurrent ? "New passphrase" : "Passphrase"}
        <input class="field mt-1 w-full" type={shown ? "text" : "password"} autocomplete={create ? "new-password" : "current-password"} bind:value={passphrase} />
      </label>
      {#if create}
        <label class="block text-xs font-medium text-ink-dim">Type it again
          <input class="field mt-1 w-full" type={shown ? "text" : "password"} autocomplete="new-password" bind:value={again} />
        </label>
      {/if}
      <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={shown} /> Show passphrase</label>
      {#if problem}<p class="text-sm text-bad" role="alert">{problem}</p>{/if}
    </div>
    <div class="mt-5 grid grid-cols-2 gap-2">
      <button type="button" class="btn btn-secondary" disabled={busy} onclick={oncancel}>Cancel</button>
      <button type="submit" class="btn btn-primary" disabled={busy}>{busy ? "Working…" : confirmLabel}</button>
    </div>
    {#if plainLabel}
      <button type="button" class="btn btn-ghost btn-sm mt-2 w-full" disabled={busy} onclick={() => onplain?.()}>{plainLabel}</button>
    {/if}
  </form>
  </div>
</div>
