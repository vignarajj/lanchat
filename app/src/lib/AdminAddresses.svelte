<script lang="ts">
  // Where people join (0.10.4): the addresses of this computer as people type them, whether the
  // certificate names each (a missing one means a browser warning), a copy button and a QR code.
  // Read-only: renewing the certificate is not something a web page can start. The service renews it
  // by itself (scripts/run-server.sh checks daily); by hand it is a command on the server computer.
  import { joinAddressNotes, joinAddressRows, type JoinAddressReport } from "./admin-certificate.ts";
  import { admin } from "./admin.svelte.ts";
  import { qrPath } from "./invite.ts";
  import Icon from "./Icon.svelte";

  let { addresses }: { addresses: readonly JoinAddressReport[] | undefined } = $props();

  const rows = $derived(joinAddressRows(addresses));
  const notes = $derived(joinAddressNotes(addresses));
  let copied = $state("");
  let shown = $state("");

  async function copy(url: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(url);
      copied = url;
      setTimeout(() => (copied = ""), 1_600);
    } catch {
      copied = "";
    }
  }
</script>

<section class="space-y-3" aria-label="Where people join">
  <h3 class="section-title">Where people join</h3>

  {#if rows.length > 0}
    <ul class="card divide-y divide-line overflow-hidden bg-surface-0">
      {#each rows as row (row.address)}
        <li>
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
            <span class="min-w-[15rem] flex-1">
              <span class="block break-all font-mono text-sm font-semibold select-all">{row.url}</span>
              <span class="mt-0.5 flex items-center gap-1 text-xs {row.covered ? 'text-good' : 'text-warn'}">
                <Icon name={row.covered ? "check" : "alert"} size={13} /> {admin.config?.managedTls && row.covered ? "Certificate names this host" : row.status}
              </span>
            </span>
            <button type="button" class="btn btn-ghost btn-sm" onclick={() => copy(row.url)}>
              <Icon name={copied === row.url ? "check" : "copy"} size={14} /> {copied === row.url ? "Copied" : "Copy"}
            </button>
            <button type="button" class="btn btn-ghost btn-sm" aria-expanded={shown === row.url} aria-label="QR code for {row.url}" onclick={() => (shown = shown === row.url ? "" : row.url)}>
              <Icon name="qr" size={14} /> QR
            </button>
          </div>
          {#if shown === row.url}
            {@const code = qrPath(row.url)}
            <div class="border-t border-line bg-surface-1 p-3">
              <!-- Always dark on white: phone cameras read that most reliably, in any theme. -->
              <svg class="mx-auto block w-full max-w-48 rounded-2xl bg-white" viewBox={`0 0 ${code.size} ${code.size}`} shape-rendering="crispEdges" role="img" aria-label="QR code for {row.url}">
                <path d={code.d} fill="#000000" />
              </svg>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#each notes as note (note)}
    <p class="flex items-start gap-2 text-xs {rows.length === 0 ? 'text-warn' : 'text-ink-dim'}"><Icon name="alert" size={14} class="mt-px shrink-0" /> {note}</p>
  {/each}
  <p class="text-xs text-ink-dim">
    {#if admin.config?.managedTls}
      Share this hostname on the local network. If the browser warns, stop and check DNS and the certificate chain with the operator.
    {:else}
    Give this computer a fixed address in your router (a DHCP reservation) so these stay the same. Run as a service, it checks its certificate every day and renews it by itself; devices need nothing.
    {/if}
  </p>
</section>
