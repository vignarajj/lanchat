<script lang="ts">
  import Icon, { type IconName } from "./Icon.svelte";

  let {
    avatar = "",
    nick = "?",
    icon,
    px = 40,
  }: {
    avatar?: string;
    nick?: string;
    /** Show an icon instead of an initial (e.g. groups). */
    icon?: IconName;
    px?: number;
  } = $props();

  const isImage = $derived(avatar.startsWith("data:image/"));
  const initial = $derived(nick.trim().charAt(0).toUpperCase() || "?");
</script>

{#if isImage}
  <img
    src={avatar}
    alt=""
    class="shrink-0 rounded-full object-cover ring-1 ring-line"
    style={`width:${px}px;height:${px}px`}
  />
{:else}
  <span
    class="grid shrink-0 place-items-center rounded-full border border-line-strong bg-surface-2 font-semibold text-ink"
    style={`width:${px}px;height:${px}px;font-size:${Math.round(px * (avatar ? 0.5 : 0.42))}px`}
    aria-hidden="true"
  >
    {#if icon}
      <Icon name={icon} size={Math.round(px * 0.48)} />
    {:else}
      {avatar || initial}
    {/if}
  </span>
{/if}
