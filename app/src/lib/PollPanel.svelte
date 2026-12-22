<script lang="ts">
  // Ask the group a question.
  import { POLL_OPTION_MAX, POLL_OPTIONS_MAX, POLL_QUESTION_MAX, type AppPayload } from "./app-message.ts";

  let { onapp, onclose }: {
    onapp: (app: AppPayload, text: string) => void;
    onclose: () => void;
  } = $props();

  let question = $state("");
  let options = $state(["", ""]);
  const filled = $derived(options.map((o) => o.trim()).filter(Boolean));
  const ready = $derived(question.trim() !== "" && filled.length >= 2);

  function send(event: SubmitEvent): void {
    event.preventDefault();
    if (!ready) return;
    const q = question.trim();
    const lines = filled.map((option, i) => `${i + 1}. ${option}`).join("\n");
    onapp({ t: "poll", q, o: filled }, `Poll: ${q}\n${lines}`);
    onclose();
  }
</script>

<form class="card mb-2 max-h-[50vh] space-y-2 overflow-y-auto bg-surface-1 p-3" aria-label="New poll" onsubmit={send}>
  <input class="field w-full" placeholder="Question" aria-label="Question" maxlength={POLL_QUESTION_MAX} bind:value={question} />
  {#each options as _, index (index)}
    <input class="field w-full" placeholder="Choice {index + 1}" aria-label="Choice {index + 1}" maxlength={POLL_OPTION_MAX} bind:value={options[index]} />
  {/each}
  <div class="flex flex-wrap gap-2">
    <button type="submit" class="btn btn-primary btn-sm" disabled={!ready}>Send poll</button>
    {#if options.length < POLL_OPTIONS_MAX}
      <button type="button" class="btn btn-secondary btn-sm" onclick={() => (options = [...options, ""])}>Add a choice</button>
    {/if}
    <button type="button" class="btn btn-ghost btn-sm" onclick={onclose}>Cancel</button>
  </div>
</form>
