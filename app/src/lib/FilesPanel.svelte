<script lang="ts">
  // Everything sent and received in this browser, newest first.
  import { filesByDay } from "./file-days.ts";
  import { canSave, fileState } from "./file-label.ts";
  import Icon from "./Icon.svelte";
  import { formatBytes } from "./previews.ts";
  import type { FileRecord } from "./storage.ts";
  import { clockTime } from "./time.ts";
  import { now } from "./today.svelte.ts";

  let { files, names, onsave, onremove }: {
    files: FileRecord[];
    /** Chat id → who or which group it is with. */
    names: Record<string, string>;
    onsave: (id: string) => void;
    onremove: (file: FileRecord) => void;
  } = $props();

  const days = $derived(filesByDay(files, now()));
  const troubled = new Set(["failed", "interrupted"]);

  function who(file: FileRecord): string {
    const name = names[file.conversationId] ?? "a removed chat";
    return `${file.direction === "in" ? "From" : "To"} ${name}`;
  }
</script>

<section>
  <h1 class="text-2xl font-semibold tracking-tight">Files</h1>
  <p class="mt-1 text-sm text-ink-dim">Sent and received in this browser.</p>

  {#each days as group (group.day)}
    <h2 class="section-title mt-6">{group.day}</h2>
    <ul class="card divide-y divide-line overflow-hidden bg-surface-1">
      {#each group.files as file (file.id)}
        <li class="flex items-center gap-3 py-2 pr-2 pl-3">
          <span class="chip size-10 shrink-0 max-sm:hidden"><Icon name="file" size={19} /></span>
          <span class="min-w-0 flex-1">
            <span class="block text-sm font-medium [overflow-wrap:anywhere]">{file.name}</span>
            <span class="block text-xs tabular-nums text-ink-dim">
              {who(file)} · {formatBytes(file.size)} · {clockTime(file.createdAt)}
            </span>
            <!-- A finished send needs no state: the row already says who it went to. -->
            {#if file.state !== "complete" || (file.direction === "in" && !canSave(file))}
              <span class="block text-xs break-words {troubled.has(file.state) ? 'text-bad' : 'text-ink-dim'}">{fileState(file)}</span>
            {/if}
          </span>
          {#if canSave(file)}
            <button class="btn btn-secondary btn-sm max-sm:size-11 max-sm:px-0" onclick={() => onsave(file.id)} aria-label={`Save ${file.name}`}>
              <Icon name="download" size={15} /> <span class="max-sm:hidden">Save</span>
            </button>
          {/if}
          <button class="icon-btn icon-btn-danger size-11 shrink-0" onclick={() => onremove(file)} aria-label={`Remove ${file.name}`} title="Remove">
            <Icon name="trash" size={17} />
          </button>
        </li>
      {/each}
    </ul>
  {:else}
    <div class="card mt-5 bg-surface-1 px-6 py-12 text-center">
      <span class="chip mx-auto size-14 rounded-2xl!"><Icon name="file" size={26} /></span>
      <p class="mt-3 font-semibold">No files yet</p>
      <p class="mt-1 text-sm text-ink-dim">Send one from People, or drop it onto a chat.</p>
    </div>
  {/each}
</section>
