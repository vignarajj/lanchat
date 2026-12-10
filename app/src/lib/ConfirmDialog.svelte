<script lang="ts">
  let { open, title, body, confirmLabel = "Confirm", danger = false, onconfirm, oncancel }: {
    open: boolean;
    title: string;
    body: string;
    confirmLabel?: string;
    danger?: boolean;
    onconfirm: () => void;
    oncancel: () => void;
  } = $props();

  import { modalFocus } from "./focus.ts";
  import Icon from "./Icon.svelte";

  let confirmButton = $state<HTMLButtonElement | null>(null);

  $effect(() => {
    if (open) confirmButton?.focus();
  });

  function keydown(event: KeyboardEvent): void {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      oncancel();
    }
  }
</script>

<svelte:window onkeydown={keydown} />

{#if open}
  <div class="scrim grid animate-fade place-items-center p-4" role="presentation">
    <div
      class="dialog w-full max-w-sm animate-pop p-6"
      use:modalFocus
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-body"
    >
      <span class="chip size-11 {danger ? 'text-bad' : 'text-info'}">
        <Icon name={danger ? "alert" : "info"} size={22} />
      </span>
      <h2 id="confirm-title" class="mt-4 text-lg font-semibold tracking-tight">{title}</h2>
      <p id="confirm-body" class="mt-1.5 text-sm text-ink-dim">{body}</p>
      <div class="mt-6 grid grid-cols-2 gap-2">
        <button class="btn btn-secondary" onclick={oncancel}>
          Cancel
        </button>
        <button
          bind:this={confirmButton}
          class="btn {danger ? 'btn-danger' : 'btn-primary'}"
          onclick={onconfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  </div>
{/if}
