<script lang="ts">
  // The admin's room list (0.9): make rooms, and change who finds and enters
  // them, without being inside.
  import { PASSCODE_MIN, ROOM_NAME_MAX, validRoomCode, validPasscode } from "@protocol";
  import { admin } from "./admin.svelte.ts";
  import { adminErrorText } from "./admin-api.ts";
  import { certificateNotice, type CertificateReport, type JoinAddressReport } from "./admin-certificate.ts";
  import AdminAddresses from "./AdminAddresses.svelte";
  import Icon from "./Icon.svelte";

  interface AdminRoom {
    code: string;
    name: string | null;
    people: number;
    visible: boolean;
    locked: boolean;
    passcode: boolean;
  }

  let rooms = $state<AdminRoom[] | null>(null);
  let discovery = $state(true);
  let certificate = $state<CertificateReport | undefined>(undefined);
  let addresses = $state<JoinAddressReport[] | undefined>(undefined);
  const certificateLines = $derived(certificateNotice(certificate, admin.config?.managedTls));
  let error = $state("");
  let busy = $state(false);
  let openCode = $state("");
  let confirmDelete = $state("");
  let newName = $state("");
  let newCode = $state("");
  const cleanCode = $derived(newCode.trim().toUpperCase());
  const invalidCode = $derived(cleanCode !== "" && (/[^a-zA-Z0-9]/.test(newCode.trim()) || !validRoomCode(cleanCode)));
  let renaming = $state("");
  let passcode = $state("");
  let copied = $state("");

  async function load(): Promise<void> {
    try {
      const answer = await admin.call<{ rooms: AdminRoom[]; discovery: boolean; certificate?: CertificateReport; addresses?: JoinAddressReport[] }>("/admin/rooms");
      rooms = answer.rooms;
      discovery = answer.discovery;
      certificate = answer.certificate;
      addresses = answer.addresses;
    } catch (failure) {
      error = adminErrorText(failure);
    }
  }

  $effect(() => {
    void load();
    // People come and go while this is open.
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  });

  async function send(path: string, body: unknown): Promise<boolean> {
    if (busy) return false;
    busy = true;
    error = "";
    try {
      await admin.call(path, body);
      await load();
      return true;
    } catch (failure) {
      error = adminErrorText(failure);
      return false;
    } finally {
      busy = false;
    }
  }

  const change = (code: string, fields: Record<string, unknown>): Promise<boolean> => send("/admin/room", { code, ...fields });

  async function add(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy || invalidCode) return;
    if (await send("/admin/rooms", { name: newName, code: cleanCode })) newName = newCode = "";
  }

  function toggle(room: AdminRoom): void {
    openCode = openCode === room.code ? "" : room.code;
    renaming = room.name ?? "";
    passcode = "";
    confirmDelete = "";
    error = "";
  }

  async function copy(code: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(code);
      copied = code;
      setTimeout(() => (copied = ""), 1_600);
    } catch {
      copied = "";
    }
  }
</script>

{#snippet setting(label: string, hint: string, on: boolean, disabled: boolean, flip: () => void)}
  <div class="flex items-center gap-3">
    <span class="min-w-0 flex-1">
      <span class="block text-sm font-medium">{label}</span>
      <span class="block text-xs text-ink-dim">{hint}</span>
    </span>
    <button type="button" role="switch" aria-checked={on} aria-label={label} class="switch" {disabled} onclick={flip}></button>
  </div>
{/snippet}

{#if rooms !== null}<AdminAddresses {addresses} />{/if}

<section class="space-y-3" aria-label="Rooms">
  <h3 class="section-title">Rooms</h3>

  {#if certificateLines.length > 0}
    <div class="rounded-card border border-warn/40 bg-surface-1 p-3 text-sm" role="alert">
      <p class="flex items-start gap-2 font-semibold text-warn"><Icon name="alert" size={18} /> {certificateLines[0]}</p>
      {#each certificateLines.slice(1) as line (line)}
        <p class="mt-1 pl-[26px] text-xs text-ink-dim">{line}</p>
      {/each}
    </div>
  {/if}

  <form class="flex flex-wrap gap-2" onsubmit={add}>
    <input class="field min-w-0 flex-[2_1_9rem]" aria-label="New room name" placeholder="New room name" maxlength={ROOM_NAME_MAX} autocomplete="off" bind:value={newName} />
    <input
      class="field min-w-0 flex-[1_1_6rem] font-mono uppercase placeholder:font-sans placeholder:normal-case"
      aria-label="Room code (optional)"
      placeholder="Code"
      maxlength="6"
      autocomplete="off"
      spellcheck="false"
      aria-invalid={invalidCode}
      aria-describedby="room-code-help"
      bind:value={newCode}
    />
    <button type="submit" class="btn btn-primary max-sm:w-full" disabled={busy || invalidCode}>
      <Icon name="plus" size={16} /> Add
    </button>
  </form>
  <p id="room-code-help" class="text-xs {invalidCode ? 'text-bad' : 'text-ink-dim'}">Leave the code empty to generate one, or enter six letters (A–Z) or digits (0–9).</p>

  {#if error}
    <p class="flex items-start gap-2 text-sm text-bad" role="alert"><Icon name="alert" size={18} /> {error}</p>
  {/if}

  {#if rooms === null}
    <p class="text-sm text-ink-dim" role="status">Loading rooms…</p>
  {:else if rooms.length === 0}
    <p class="rounded-card border border-dashed border-line-strong p-3 text-xs text-ink-dim">No rooms yet. Add one above.</p>
  {:else}
    <ul class="card divide-y divide-line overflow-hidden bg-surface-0">
      {#each rooms as room (room.code)}
        {@const open = openCode === room.code}
        <li>
          <button type="button" class="flex w-full items-center gap-3 px-3 py-2.5 text-left transition hover:bg-surface-2" aria-expanded={open} onclick={() => toggle(room)}>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-semibold">{room.name ?? "Unnamed room"}</span>
              <span class="block truncate text-xs text-ink-dim">
                <span class="font-mono tracking-[0.14em]">{room.code}</span> · {room.people === 0 ? "empty" : `${room.people} here`}
              </span>
            </span>
            {#if room.visible}<span class="text-good" role="img" aria-label="Listed nearby" title="Listed nearby"><Icon name="wifi" size={15} /></span>{/if}
            {#if room.locked}<span class="text-bad" role="img" aria-label="Locked" title="Locked"><Icon name="lock" size={15} /></span>
            {:else if room.passcode}<span class="text-warn" role="img" aria-label="Passcode needed" title="Passcode needed"><Icon name="lock" size={15} /></span>{/if}
            <Icon name="chevron" size={14} class="shrink-0 text-ink-faint transition {open ? 'rotate-90' : ''}" />
          </button>
          {#if open}
            <div class="space-y-3.5 border-t border-line bg-surface-1 p-3">
              <form
                class="flex gap-2"
                onsubmit={(event) => {
                  event.preventDefault();
                  void change(room.code, { name: renaming.trim() === "" ? null : renaming });
                }}
              >
                <input class="field min-w-0 flex-1" aria-label="Room name" placeholder="Unnamed room" maxlength={ROOM_NAME_MAX} autocomplete="off" bind:value={renaming} />
                <button type="submit" class="btn btn-secondary" disabled={busy || renaming.trim() === (room.name ?? "")}>Rename</button>
              </form>
              {@render setting(
                "Show in nearby rooms",
                !discovery ? "The operator has turned the nearby list off." : "People can ask to join while someone is in it.",
                room.visible,
                busy || (!discovery && !room.visible),
                () => void change(room.code, { visible: !room.visible }),
              )}
              {@render setting("Lock", "No one new can join.", room.locked, busy, () => void change(room.code, { locked: !room.locked }))}
              <form
                class="flex gap-2"
                onsubmit={async (event) => {
                  event.preventDefault();
                  if (await change(room.code, { passcode })) passcode = "";
                }}
              >
                <input
                  type="password"
                  class="field min-w-0 flex-1"
                  aria-label="Room passcode"
                  placeholder={room.passcode ? "New room passcode" : `Passcode (${PASSCODE_MIN}+ characters)`}
                  maxlength="32"
                  autocomplete="off"
                  bind:value={passcode}
                />
                <button type="submit" class="btn btn-secondary" disabled={busy || !validPasscode(passcode)}>{room.passcode ? "Change" : "Set"}</button>
                {#if room.passcode}
                  <button type="button" class="btn btn-ghost" disabled={busy} onclick={() => change(room.code, { passcode: null })}>Remove</button>
                {/if}
              </form>
              <div class="flex flex-wrap items-center gap-2">
                <button type="button" class="btn btn-ghost btn-sm" onclick={() => copy(room.code)}>
                  <Icon name={copied === room.code ? "check" : "copy"} size={14} /> {copied === room.code ? "Copied" : "Copy code"}
                </button>
                <span class="flex-1"></span>
                {#if confirmDelete === room.code}
                  <span class="text-xs text-ink-dim">Everyone is signed out of it.</span>
                  <button type="button" class="btn btn-ghost btn-sm" onclick={() => (confirmDelete = "")}>Keep</button>
                  <button type="button" class="btn btn-danger btn-sm" disabled={busy} onclick={() => send("/admin/room/delete", { code: room.code })}>Delete room</button>
                {:else}
                  <button type="button" class="btn btn-danger-quiet btn-sm" onclick={() => (confirmDelete = room.code)}>
                    <Icon name="trash" size={14} /> Delete
                  </button>
                {/if}
              </div>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>
