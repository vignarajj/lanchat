<script lang="ts">
  // The largest file anyone on this server may send (0.9).
  import { FILE_LIMITS_MIB } from "@protocol";
  import { admin } from "./admin.svelte.ts";
  import { adminErrorText } from "./admin-api.ts";
  import Icon from "./Icon.svelte";

  const MIB = 1024 * 1024;
  const label = (mib: number): string => (mib >= 1024 ? `${mib / 1024} GiB` : `${mib} MiB`);

  let error = $state("");
  let saved = $state(false);
  let busy = $state(false);

  const current = $derived(admin.config?.maxFileBytes ?? 0);

  async function pick(event: Event): Promise<void> {
    const select = event.currentTarget as HTMLSelectElement;
    const bytes = Number(select.value);
    busy = true;
    error = "";
    saved = false;
    try {
      await admin.setFileLimit(bytes === 0 ? null : bytes);
      saved = true;
    } catch (failure) {
      error = adminErrorText(failure);
      select.value = String(current);
    } finally {
      busy = false;
    }
  }
</script>

<section class="space-y-3 border-t border-line pt-4" aria-label="File size">
  <h3 class="section-title">File size</h3>
  <label class="flex items-center gap-3 text-sm font-medium">
    <span class="min-w-0 flex-1">Largest file in a chat</span>
    <select class="field w-auto" value={String(current)} disabled={busy} onchange={pick}>
      {#each FILE_LIMITS_MIB as mib (mib)}
        <option value={String(mib * MIB)}>{label(mib)}</option>
      {/each}
      <option value="0">No limit</option>
    </select>
  </label>
  {#if error}
    <p class="flex items-start gap-2 text-sm text-bad" role="alert"><Icon name="alert" size={18} /> {error}</p>
  {/if}
  <p class="text-xs text-ink-dim" aria-live="polite">
    {saved ? "Saved. People in rooms follow it now." : "Phones stay at 100 MiB or less, and group chats at 25 MiB or less."}
  </p>
</section>
