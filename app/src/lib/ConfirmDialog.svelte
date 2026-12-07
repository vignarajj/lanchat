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
  <div class="fixed inset-0 z-50 grid animate-fade place-items-center bg-black/60 p-4 backdrop-blur-sm" role="presentation">
    <div
      class="w-full max-w-sm animate-pop rounded-card border border-line-strong bg-surface-1 p-6 shadow-2xl"
      use:modalFocus
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-body"
    >
      <span class="chip size-11 {danger ? 'text-hue-rose' : 'text-hue-blue'}">
        <Icon name={danger ? "alert" : "info"} size={22} />
      </span>
      <h2 id="confirm-title" class="mt-4 text-lg font-semibold tracking-tight">{title}</h2>
      <p id="confirm-body" class="mt-1.5 text-sm text-ink-dim">{body}</p>
      <div class="mt-6 grid grid-cols-2 gap-2">
        <button class="rounded-xl bg-surface-2 px-4 py-2.5 text-sm font-medium transition hover:bg-surface-3" onclick={oncancel}>
          Cancel
        </button>
        <button
          bind:this={confirmButton}
          class="rounded-xl px-4 py-2.5 text-sm font-semibold transition hover:brightness-110 {danger ? 'bg-solid-rose text-white' : 'bg-accent text-accent-ink'}"
          onclick={onconfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  </div>
{/if}
