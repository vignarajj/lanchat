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
  <div class="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" role="presentation">
    <div
      class="w-full max-w-md rounded-card bg-surface-1 p-5 shadow-xl"
      use:modalFocus
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-body"
    >
      <h2 id="confirm-title" class="text-lg font-semibold">{title}</h2>
      <p id="confirm-body" class="mt-2 text-sm text-ink-dim">{body}</p>
      <div class="mt-5 flex justify-end gap-2">
        <button class="rounded-lg bg-surface-2 px-4 py-2 text-sm hover:bg-line" onclick={oncancel}>
          Cancel
        </button>
        <button
          bind:this={confirmButton}
          class="rounded-lg px-4 py-2 text-sm font-semibold text-white {danger ? 'bg-bad' : 'bg-accent'}"
          onclick={onconfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  </div>
{/if}