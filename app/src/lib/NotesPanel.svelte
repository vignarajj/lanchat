<script lang="ts">
  // Your own notes. They stay in this browser and are never sent.
  import { onDestroy, onMount } from "svelte";
  import { highlightBlock } from "./code-blocks.ts";
  import { beforeLock } from "./app-lock.ts";
  import { decryptBackup, encryptBackup, isEncryptedBackup } from "./backup-crypto.ts";
  import { downloadJSON } from "./data-controls.ts";
  import PassphraseDialog from "./PassphraseDialog.svelte";
  import { EXPORT_ACCOUNT } from "./passphrase.ts";
  import { runTool } from "./devtools.ts";
  import Icon from "./Icon.svelte";
  import { deleteNote, importNotes, listNotes, newNote, NOTE_TITLE_MAX, saveNote, searchNotes, type Note, type NoteKind } from "./notes-db.ts";
  import { listStamp } from "./time.ts";
  import { now } from "./today.svelte.ts";

  let notes = $state<Note[]>([]);
  let open = $state<Note | null>(null);
  let status = $state("");
  let problem = $state("");
  let confirming = $state(false);
  let query = $state("");
  const found = $derived(searchNotes(notes, query));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unsaved: Note | null = null;

  const fail = (error: unknown) => (problem = error instanceof Error ? error.message : "Notes are not available in this browser.");

  async function refresh(): Promise<void> {
    try {
      notes = await listNotes();
    } catch (error) {
      fail(error);
    }
  }
  onMount(() => void refresh());
  onDestroy(() => void flush());
  onDestroy(beforeLock(flush));

  async function flush(): Promise<void> {
    clearTimeout(timer);
    const note = unsaved;
    unsaved = null;
    if (!note) return;
    try {
      await saveNote(note);
      status = "Saved";
      problem = "";
    } catch (error) {
      status = "Not saved";
      fail(error);
    }
  }

  function change(patch: Partial<Note>): void {
    if (!open) return;
    open = { ...open, ...patch, updatedAt: Date.now() };
    unsaved = $state.snapshot(open);
    status = "Saving…";
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), 250);
  }

  async function add(): Promise<void> {
    await flush();
    const note = { ...newNote(""), title: "" };
    try {
      await saveNote(note);
      open = note;
      status = "Saved";
    } catch (error) {
      fail(error);
    }
    await refresh();
  }

  async function back(): Promise<void> {
    await flush();
    open = null;
    confirming = false;
    await refresh();
  }

  async function remove(): Promise<void> {
    if (!open) return;
    clearTimeout(timer);
    unsaved = null;
    try {
      await deleteNote(open.id);
    } catch (error) {
      fail(error);
    }
    await back();
  }

  function format(): void {
    if (!open) return;
    const result = runTool("json", open.body);
    if (result.ok) change({ body: result.output });
    else problem = result.error;
  }

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(open?.body ?? "");
      status = "Copied";
    } catch {
      problem = "Can’t copy here.";
    }
  }

  let asking = $state<{ kind: "export" } | { kind: "import"; text: string } | null>(null);
  let fileInput = $state<HTMLInputElement | null>(null);

  async function exportNotes(passphrase: string | null): Promise<void> {
    const json = `${JSON.stringify({ notes: $state.snapshot(notes) }, null, 2)}\n`;
    downloadJSON(passphrase === null ? "lanchat-notes.json" : "lanchat-notes.encrypted.json", passphrase === null ? json : await encryptBackup(json, passphrase));
    asking = null;
  }

  async function addFrom(text: string): Promise<void> {
    const added = await importNotes(text);
    asking = null;
    problem = "";
    status = `Added ${added} note${added === 1 ? "" : "s"}.`;
    await refresh();
  }

  async function picked(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      if (isEncryptedBackup(text)) asking = { kind: "import", text };
      else await addFrom(text);
    } catch (error) {
      fail(error);
    }
  }

  function highlighted(node: HTMLPreElement, value: { body: string; lang: string }) {
    const show = (next: typeof value) => {
      node.textContent = next.body;
      node.dataset["lang"] = next.lang;
      highlightBlock(node).catch(() => {});
    };
    show(value);
    return { update: show };
  }
</script>

<!-- A reload or a closed tab should not cost the last words typed. -->
<svelte:window onpagehide={() => void flush()} />

{#if problem}
  <p class="banner banner-warn mb-3" role="alert">{problem}</p>
{/if}

{#if open}
  <div class="space-y-3">
    <div class="flex items-center gap-2">
      <button type="button" class="icon-btn" aria-label="Back to notes" onclick={back}><Icon name="back" size={18} /></button>
      <input class="field min-w-0 flex-1" aria-label="Note title" placeholder="Title" maxlength={NOTE_TITLE_MAX} value={open.title} oninput={(e) => change({ title: e.currentTarget.value })} />
      <span class="shrink-0 text-xs text-ink-faint" role="status">{status}</span>
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <select class="field min-h-9 py-1" aria-label="Note type" value={open.kind} onchange={(e) => change({ kind: e.currentTarget.value as NoteKind })}>
        <option value="text">Text</option>
        <option value="code">Code</option>
        <option value="json">JSON</option>
      </select>
      {#if open.kind === "code"}
        <input class="field min-h-9 w-32 py-1" aria-label="Language" placeholder="Language" value={open.lang} oninput={(e) => change({ lang: e.currentTarget.value.trim() })} />
      {/if}
      {#if open.kind === "json"}
        <button type="button" class="btn btn-secondary btn-sm" onclick={format}>Format JSON</button>
      {/if}
      <button type="button" class="btn btn-secondary btn-sm" onclick={copy}>Copy</button>
      {#if confirming}
        <button type="button" class="btn btn-danger btn-sm" onclick={remove}>Delete for good</button>
        <button type="button" class="btn btn-ghost btn-sm" onclick={() => (confirming = false)}>Keep</button>
      {:else}
        <button type="button" class="btn btn-ghost btn-sm text-bad" onclick={() => (confirming = true)}>Delete</button>
      {/if}
    </div>
    <textarea class="field min-h-[40vh] w-full py-2 text-sm {open.kind === 'text' ? '' : 'font-mono'}" aria-label="Note" spellcheck={open.kind === "text"} value={open.body} oninput={(e) => change({ body: e.currentTarget.value })}></textarea>
    {#if open.kind !== "text" && open.body}
      <pre class="card max-h-[40vh] overflow-auto bg-surface-2 p-3 text-xs" use:highlighted={{ body: open.body, lang: open.kind === "json" ? "json" : open.lang }}></pre>
    {/if}
  </div>
{:else}
  <div class="flex flex-wrap gap-2">
    <button type="button" class="btn btn-primary" onclick={add}><Icon name="plus" size={16} stroke={2.2} /> New note</button>
    {#if notes.length > 0}
      <button type="button" class="btn btn-secondary" onclick={() => (asking = { kind: "export" })}>Export notes</button>
    {/if}
    <input bind:this={fileInput} type="file" accept=".json,application/json" class="hidden" onchange={picked} aria-label="Notes file" />
    <button type="button" class="btn btn-secondary" onclick={() => fileInput?.click()}>Import notes</button>
  </div>
  {#if status}<p class="mt-2 text-xs text-ink-dim" role="status">{status}</p>{/if}
  {#if notes.length > 0}
    <input type="search" class="field mt-3 w-full" aria-label="Search notes" placeholder="Search notes" bind:value={query} />
  {/if}
  <ul class="mt-4 space-y-1">
    {#each found as note (note.id)}
      <li>
        <button type="button" class="card w-full bg-surface-1 px-3 py-2.5 text-left hover:bg-surface-2" onclick={() => ((open = { ...note }), (status = ""))}>
          <span class="flex items-baseline justify-between gap-2">
            <span class="truncate font-semibold">{note.title || "Untitled"}</span>
            <span class="shrink-0 text-[11px] text-ink-dim">{listStamp(note.updatedAt, now())}</span>
          </span>
          <span class="mt-0.5 block truncate text-sm text-ink-dim">{note.kind === "text" ? note.body : `${note.kind.toUpperCase()} · ${note.body}`}</span>
        </button>
      </li>
    {:else}
      <li class="py-10 text-center text-sm text-ink-dim">{notes.length > 0 ? "No note has those words." : "No notes yet. Write one, or save a message from a chat."}</li>
    {/each}
  </ul>
{/if}

{#if asking?.kind === "export"}
  <PassphraseDialog
    account={EXPORT_ACCOUNT}
    title="Export notes"
    body="The file is encrypted with this passphrase. It cannot be recovered, so keep it somewhere safe."
    create
    confirmLabel="Save encrypted"
    plainLabel="Save without encryption"
    onsubmit={exportNotes}
    onplain={() => void exportNotes(null)}
    oncancel={() => (asking = null)}
  />
{:else if asking?.kind === "import"}
  {@const text = asking.text}
  <PassphraseDialog
    account={EXPORT_ACCOUNT}
    title="Open encrypted notes"
    body="Enter the passphrase this file was saved with."
    confirmLabel="Import"
    onsubmit={async (passphrase) => addFrom(await decryptBackup(text, passphrase))}
    oncancel={() => (asking = null)}
  />
{/if}
