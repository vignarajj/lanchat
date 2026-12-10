<script lang="ts">
  // Settings → AI assist (0.7 phase C). Fields are edited locally and saved on
  // Save or Test, because a half-typed address is not a valid setting. The
  // operator's allow-list decides whether this section does anything at all.
  import { untrack } from "svelte";
  import type { AiProvider } from "./ai-settings.ts";
  import { checkBaseUrl, checkOriginAllowed } from "./ai-settings.ts";
  import type { AiService, TestOutcome } from "./ai-service.ts";
  import Icon from "./Icon.svelte";

  let { ai }: { ai: AiService } = $props();

  let rev = $state(0);
  $effect(() => ai.subscribe(() => rev++));
  const status = $derived.by(() => {
    void rev;
    return ai.status();
  });
  const allowed = $derived.by(() => {
    void rev;
    return ai.aiOrigins;
  });
  const models = $derived.by(() => {
    void rev;
    return ai.models;
  });
  const hasKey = $derived.by(() => {
    void rev;
    return ai.hasKey;
  });
  const target = $derived.by(() => {
    void rev;
    return ai.target();
  });

  const initial = untrack(() => ai.settings);
  let provider = $state<AiProvider>(initial.provider);
  let address = $state(initial.baseUrl);
  let model = $state(initial.model);
  let remember = $state(initial.remember);
  let keyText = $state("");
  let testing = $state(false);
  let result = $state<TestOutcome | null>(null);
  let saved = $state(false);

  const check = $derived(checkBaseUrl(address, provider));
  const gate = $derived(check.ok ? checkOriginAllowed(check.url, allowed) : null);
  const stored = $derived.by(() => {
    void rev;
    return ai.settings;
  });
  const dirty = $derived(
    provider !== stored.provider ||
      (check.ok ? check.url : address.trim()) !== stored.baseUrl ||
      model.trim() !== stored.model ||
      remember !== stored.remember ||
      keyText.trim() !== "",
  );
  const canSave = $derived(check.ok && dirty);

  function save(): boolean {
    if (!check.ok) return false;
    const patch: Parameters<AiService["update"]>[0] = { provider, baseUrl: check.url, model: model.trim(), remember };
    if (keyText.trim() !== "") patch.key = keyText;
    const ok = ai.update(patch);
    keyText = "";
    saved = ok;
    if (!ok) result = null;
    return ok;
  }

  async function test(): Promise<void> {
    if (!check.ok) return;
    if (dirty) save();
    testing = true;
    result = null;
    result = await ai.test();
    testing = false;
  }

  function changeProvider(next: AiProvider): void {
    provider = next;
    result = null;
    if (next === "ollama" && address.trim() === "") address = "http://localhost:11434";
  }

  function remove(): void {
    ai.clear();
    const fresh = ai.settings;
    provider = fresh.provider;
    address = fresh.baseUrl;
    model = fresh.model;
    remember = fresh.remember;
    keyText = "";
    result = null;
    saved = false;
  }
</script>

<div>
  <h2 class="mb-2 px-1 text-[11px] font-semibold tracking-wider text-ink-faint uppercase">AI assist</h2>
  <div class="rounded-card border border-line bg-surface-1 p-4 sm:p-5" data-testid="ai-section">
    {#if status === "checking"}
      <p class="text-sm text-ink-dim">Checking what this server allows…</p>
    {:else if status === "off"}
      <div class="flex items-start gap-3">
        <span class="chip size-10 shrink-0 text-hue-amber"><Icon name="sparkles" size={19} /></span>
        <div class="text-sm">
          <p class="font-medium">Turned off by the operator</p>
          <p class="mt-0.5 text-xs text-ink-dim">
            AI assist can improve your drafts with a model you choose. Whoever runs this server can allow it; until then nothing is sent anywhere.
          </p>
        </div>
      </div>
    {:else}
      <div class="flex items-start gap-3">
        <span class="chip size-10 shrink-0 text-hue-violet"><Icon name="sparkles" size={19} /></span>
        <p class="text-xs text-ink-dim">
          Improve your drafts with a model you choose. Your draft goes straight from this browser to the model; this server never sees it. Nothing is
          read until you ask, and the result only fills the message box.
        </p>
      </div>

      <div class="mt-4 grid grid-cols-2 gap-2" role="radiogroup" aria-label="Where the model runs">
        {#each [{ id: "ollama", label: "Ollama", sub: "On this device" }, { id: "openai", label: "Cloud model", sub: "OpenAI-style API" }] as option (option.id)}
          <button
            type="button"
            class="rounded-xl border px-3 py-2.5 text-left text-sm transition {provider === option.id
              ? 'border-ink bg-surface-0 font-semibold'
              : 'border-line bg-surface-0 text-ink-dim hover:border-line-strong hover:text-ink'}"
            role="radio"
            aria-checked={provider === option.id}
            onclick={() => changeProvider(option.id as AiProvider)}
          >
            {option.label}
            <span class="block text-[11px] font-normal text-ink-dim">{option.sub}</span>
          </button>
        {/each}
      </div>

      <div class="mt-4 space-y-1.5">
        <label class="block text-xs font-medium text-ink-dim" for="ai-url">Address</label>
        <input
          id="ai-url"
          class="w-full rounded-xl border border-line bg-surface-0 px-3 py-2 text-sm transition outline-none focus:border-ink"
          placeholder={provider === "ollama" ? "http://localhost:11434" : "The provider's API address, ending in /v1"}
          autocomplete="off"
          spellcheck="false"
          bind:value={address}
          oninput={() => (result = null)}
        />
        {#if !check.ok && address.trim() !== ""}
          <p class="text-xs text-hue-amber" role="alert">{check.error}</p>
        {:else if gate && !gate.allowed}
          <p class="text-xs text-hue-amber" role="alert" data-testid="ai-not-allowed">
            This server does not allow calls to {gate.origin}. Ask the person who runs it to add that address to AI_ORIGINS.
          </p>
        {/if}
        <p class="text-[11px] text-ink-faint">
          Allowed on this server:
          {#each allowed as origin, i (origin)}
            <button
              type="button"
              class="font-mono underline decoration-dotted underline-offset-2 hover:text-ink"
              onclick={() => {
                address = origin;
                result = null;
              }}>{origin}</button
            >{i < allowed.length - 1 ? ", " : ""}
          {/each}
        </p>
      </div>

      <div class="mt-3 space-y-1.5">
        <label class="block text-xs font-medium text-ink-dim" for="ai-model">Model</label>
        <input
          id="ai-model"
          class="w-full rounded-xl border border-line bg-surface-0 px-3 py-2 text-sm transition outline-none focus:border-ink"
          placeholder={provider === "ollama" ? "llama3" : "model name"}
          list="ai-models"
          autocomplete="off"
          spellcheck="false"
          maxlength="200"
          bind:value={model}
          oninput={() => (result = null)}
        />
        <datalist id="ai-models">
          {#each models as m (m.id)}<option value={m.id}></option>{/each}
        </datalist>
      </div>

      {#if provider === "openai"}
        <div class="mt-3 space-y-1.5">
          <label class="block text-xs font-medium text-ink-dim" for="ai-key">API key</label>
          <input
            id="ai-key"
            type="password"
            class="w-full rounded-xl border border-line bg-surface-0 px-3 py-2 text-sm transition outline-none focus:border-ink"
            placeholder={hasKey ? "A key is set. Type to replace it." : "Paste your key"}
            autocomplete="off"
            spellcheck="false"
            maxlength="512"
            bind:value={keyText}
          />
          <label class="flex items-start gap-2 pt-1 text-xs text-ink-dim">
            <input id="ai-remember" type="checkbox" class="mt-0.5" bind:checked={remember} />
            <span>
              Remember on this device. A remembered key is saved, unencrypted, in this browser's storage. Leave this off to keep the key only until you
              close the tab.
            </span>
          </label>
        </div>
      {/if}

      <div class="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-accent-ink transition hover:opacity-90 disabled:opacity-30"
          disabled={!check.ok || testing}
          onclick={test}
        >
          {testing ? "Testing…" : "Test connection"}
        </button>
        <button
          type="button"
          class="rounded-xl border border-line px-4 py-2 text-sm transition hover:bg-surface-2 disabled:opacity-30"
          disabled={!canSave || testing}
          onclick={save}
        >
          Save
        </button>
        <span class="flex-1"></span>
        <button type="button" class="rounded-xl px-3 py-2 text-xs text-hue-rose transition hover:bg-surface-2" onclick={remove}>
          Remove AI settings
        </button>
      </div>

      {#if saved && !dirty && !result}
        <p class="mt-3 flex items-center gap-1.5 text-xs text-hue-green" role="status"><Icon name="check" size={14} /> Saved</p>
      {/if}
      {#if result?.ok}
        <div class="mt-3 space-y-1.5" role="status">
          <p class="flex flex-wrap items-center gap-2 text-sm">
            <span class="text-hue-green"><Icon name="check" size={16} /></span>
            Connected. {result.models.length} model{result.models.length === 1 ? "" : "s"} found.
            <span
              class="rounded-full px-2 py-0.5 text-[11px] font-semibold {result.target.kind === 'local' ? 'bg-hue-green/15 text-hue-green' : 'bg-hue-amber/15 text-hue-amber'}"
              data-testid="ai-badge">{result.target.label}</span
            >
          </p>
          {#if model.trim() === ""}
            <p class="text-xs text-ink-dim">Now choose a model: click the Model box to see the list.</p>
          {:else if !result.modelFound}
            <p class="text-xs text-hue-amber">That model is not on the server. Pick one from the list in the Model box.</p>
          {/if}
        </div>
      {:else if result && !result.ok}
        <p class="mt-3 flex items-start gap-1.5 text-xs text-hue-amber" role="alert" data-testid="ai-error">
          <span class="mt-0.5"><Icon name="info" size={14} /></span>{result.error.message}
        </p>
      {/if}
      {#if target && target.kind === "cloud" && status === "ready"}
        <p class="mt-3 text-xs text-ink-dim" data-testid="ai-cloud-note">
          Drafts you improve are sent to <span class="font-semibold">{target.host}</span>, outside this device.
        </p>
      {/if}
    {/if}
  </div>
</div>
