<script lang="ts">
  // Changing the rejoin PIN: the number that gets this name in from another browser.
  import { PIN_PATTERN } from "@protocol";
  import Icon from "./Icon.svelte";
  import type { PinChangeResult } from "./signaling.ts";

  let { onchange }: { onchange: (pin: string, newPin: string) => Promise<PinChangeResult> } = $props();

  const RESULT_TEXT: Record<PinChangeResult, string> = {
    ok: "PIN changed.",
    "pin-wrong": "The current PIN is not right.",
    "pin-locked-out": "Too many wrong PINs. Wait 15 minutes, then try again.",
    offline: "You are not connected to the room server. Try again once you are.",
  };

  let open = $state(false);
  let current = $state("");
  let next = $state("");
  let again = $state("");
  let busy = $state(false);
  let result = $state<PinChangeResult | null>(null);
  const ready = $derived(!busy && PIN_PATTERN.test(current) && PIN_PATTERN.test(next) && next === again);

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!ready) return;
    busy = true;
    result = await onchange(current, next);
    busy = false;
    current = "";
    if (result === "ok") {
      next = again = "";
      open = false;
    }
  }
</script>

{#snippet field(id: string, label: string, value: string, set: (value: string) => void)}
  <label class="block space-y-1.5 text-sm font-medium" for={id}>
    <span class="block">{label}</span>
    <input
      {id}
      type="password"
      inputmode="numeric"
      autocomplete="one-time-code"
      maxlength="6"
      class="field tracking-[0.35em]"
      {value}
      oninput={(event) => set(event.currentTarget.value)}
    />
  </label>
{/snippet}

<div>
  <h2 class="section-title">Your PIN</h2>
  <div class="card space-y-3 bg-surface-1 p-4">
    <div class="flex items-center gap-3">
      <span class="chip size-10"><Icon name="devices" size={19} /></span>
      <span class="min-w-0 flex-1 text-xs text-ink-dim">
        Your 6-digit PIN lets you join under your name from another browser. Forgotten it? Ask your admin to reset your name.
      </span>
    </div>
    {#if open}
      <form class="space-y-3" onsubmit={submit}>
        {@render field("pin-current", "Current PIN", current, (value) => (current = value))}
        {@render field("pin-next", "New PIN", next, (value) => (next = value))}
        {@render field("pin-next-again", "New PIN again", again, (value) => (again = value))}
        <div class="flex flex-wrap gap-2">
          <button type="submit" class="btn btn-primary btn-sm" disabled={!ready}>Save PIN</button>
          <button type="button" class="btn btn-ghost btn-sm" onclick={() => ((open = false), (current = next = again = ""), (result = null))}>Cancel</button>
        </div>
      </form>
    {:else}
      <button type="button" class="btn btn-secondary btn-sm" onclick={() => ((open = true), (result = null))}>Change PIN</button>
    {/if}
    {#if result}
      <p class="text-xs {result === 'ok' ? 'text-ink-dim' : 'text-bad'}" role="status">{RESULT_TEXT[result]}</p>
    {/if}
  </div>
</div>
