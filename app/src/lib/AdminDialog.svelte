<script lang="ts">
  // The admin's screen (0.9): set the passcode, sign in, and once in, run
  // the server's settings.
  import { admin } from "./admin.svelte.ts";
  import { adminErrorText } from "./admin-api.ts";
  import AdminRooms from "./AdminRooms.svelte";
  import AdminPeople from "./AdminPeople.svelte";
  import AdminBranding from "./AdminBranding.svelte";
  import AdminFiles from "./AdminFiles.svelte";
  import { modalFocus } from "./focus.ts";
  import Icon from "./Icon.svelte";

  let { serverUrl, onclose }: { serverUrl: string; onclose: () => void } = $props();

  let passcode = $state("");
  let again = $state("");
  let current = $state("");
  let next = $state("");
  let error = $state("");
  let done = $state("");
  let busy = $state(false);

  $effect(() => {
    void admin.refresh(serverUrl);
  });

  const view = $derived(
    !admin.config
      ? "loading"
      : !admin.config.admin
        ? "none"
        : admin.signedIn
          ? "panel"
          : admin.config.setUp
            ? "signIn"
            : admin.config.canSetUp
              ? "setUp"
              : "elsewhere",
  );

  let dialog = $state<HTMLDivElement | null>(null);
  $effect(() => {
    // Straight to the first field of each step, not the close button.
    void view;
    // The panel is a place to look around, not one field to fill.
    const frame = requestAnimationFrame(() => view !== "panel" && dialog?.querySelector<HTMLInputElement>("input")?.focus());
    return () => cancelAnimationFrame(frame);
  });

  const six = (value: string): boolean => /^\d{6}$/.test(value);
  const digits = (value: string): string => value.replace(/\D/g, "").slice(0, 6);

  async function run(action: () => Promise<void>, after = ""): Promise<void> {
    if (busy) return;
    busy = true;
    error = "";
    done = "";
    try {
      await action();
      done = after;
      passcode = again = current = next = "";
    } catch (failure) {
      error = adminErrorText(failure);
    } finally {
      busy = false;
    }
  }

  function setUp(event: SubmitEvent): void {
    event.preventDefault();
    if (passcode !== again) {
      error = "Those two passcodes do not match.";
      return;
    }
    void run(() => admin.setUp(passcode));
  }

  function signIn(event: SubmitEvent): void {
    event.preventDefault();
    void run(() => admin.signIn(passcode));
  }

  function changePasscode(event: SubmitEvent): void {
    event.preventDefault();
    void run(() => admin.changePasscode(current, next), "Passcode changed.");
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key !== "Escape") return;
    event.preventDefault();
    onclose();
  }
</script>

<svelte:window onkeydown={keydown} />

{#snippet digitField(id: string, label: string, value: string, set: (value: string) => void)}
  <div class="space-y-1.5">
    <label class="block text-sm font-medium" for={id}>{label}</label>
    <input
      {id}
      type="password"
      inputmode="numeric"
      autocomplete="off"
      maxlength="6"
      class="field font-mono tracking-[0.35em]"
      {value}
      oninput={(event) => {
        const clean = digits(event.currentTarget.value);
        event.currentTarget.value = clean;
        set(clean);
      }}
    />
  </div>
{/snippet}

<div class="scrim grid animate-fade place-items-center p-4" role="presentation">
  <div
    bind:this={dialog}
    class="dialog flex max-h-[90dvh] w-full max-w-lg animate-pop flex-col"
    use:modalFocus
    role="dialog"
    aria-modal="true"
    aria-labelledby="admin-title"
  >
    <header class="flex items-center gap-3 border-b border-line px-5 py-3.5">
      <span class="chip size-9"><Icon name="shield" size={18} /></span>
      <h2 id="admin-title" class="min-w-0 flex-1 text-lg font-semibold tracking-tight">Admin</h2>
      <button class="icon-btn" onclick={onclose} aria-label="Close" title="Close"><Icon name="x" size={18} /></button>
    </header>

    <div class="min-h-0 space-y-5 overflow-y-auto p-5">
      {#if view === "loading"}
        <p class="text-sm text-ink-dim" role="status">Asking the server…</p>
      {:else if view === "none"}
        <p class="text-sm text-ink-dim">This server has no admin: anyone on it can create rooms.</p>
      {:else if view === "elsewhere"}
        <p class="text-sm">No admin passcode has been set yet.</p>
        <p class="text-sm text-ink-dim">
          Set it on the computer that runs this server: open the app there and choose Admin. This stops anyone else on the
          network claiming it first.
        </p>
      {:else if view === "setUp"}
        <form class="space-y-4" onsubmit={setUp}>
          <p class="text-sm text-ink-dim">Choose a 6-digit passcode. Only the admin can create rooms.</p>
          {@render digitField("admin-new", "New passcode", passcode, (value) => (passcode = value))}
          {@render digitField("admin-again", "Type it again", again, (value) => (again = value))}
          <p class="banner banner-warn items-start!">
            <span class="banner-icon"><Icon name="alert" size={18} /></span>
            <span>A forgotten passcode cannot be recovered. You would have to reset the server, which erases its rooms and settings.</span>
          </p>
          <button type="submit" class="btn btn-primary w-full" disabled={busy || !six(passcode) || !six(again)}>Set passcode</button>
        </form>
      {:else if view === "signIn"}
        <form class="space-y-4" onsubmit={signIn}>
          {@render digitField("admin-passcode", "Admin passcode", passcode, (value) => (passcode = value))}
          <button type="submit" class="btn btn-primary w-full" disabled={busy || !six(passcode)}>Sign in</button>
          <p class="text-xs text-ink-dim">
            Forgot it? It cannot be recovered. On the server computer, stop the server and run the admin reset command.
          </p>
        </form>
      {:else}
        <AdminRooms />
        <AdminBranding />
        <AdminFiles />
        <AdminPeople />
        <details class="group border-t border-line pt-4">
          <summary class="flex list-none items-center gap-1.5 text-sm font-semibold [&::-webkit-details-marker]:hidden">
            <Icon name="chevron" size={14} class="transition group-open:rotate-90" /> Change passcode
          </summary>
          <form class="mt-3 space-y-3" onsubmit={changePasscode}>
            {@render digitField("admin-current", "Current passcode", current, (value) => (current = value))}
            {@render digitField("admin-next", "New passcode", next, (value) => (next = value))}
            <button type="submit" class="btn btn-secondary w-full" disabled={busy || !six(current) || !six(next)}>Change passcode</button>
          </form>
        </details>
        <button class="btn btn-ghost w-full" onclick={() => run(() => admin.signOut())}>
          <Icon name="logout" size={16} /> Sign out of admin
        </button>
      {/if}

      {#if error}
        <p class="flex items-start gap-2 text-sm text-bad" role="alert"><Icon name="alert" size={18} /> {error}</p>
      {/if}
      {#if done}
        <p class="flex items-start gap-2 text-sm text-good" role="status"><Icon name="check" size={18} /> {done}</p>
      {/if}
    </div>
  </div>
</div>
