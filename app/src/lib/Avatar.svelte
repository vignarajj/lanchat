<script lang="ts">
  import Icon, { type IconName } from "./Icon.svelte";
  import { HUE_TEXT, hueFor } from "./hue.ts";

  let {
    avatar = "",
    nick = "?",
    seed = "",
    icon,
    px = 40,
  }: {
    avatar?: string;
    nick?: string;
    /** Stable colour seed (profile id); falls back to the name. */
    seed?: string;
    /** Show an icon instead of an initial (e.g. groups). */
    icon?: IconName;
    px?: number;
  } = $props();

  const isImage = $derived(avatar.startsWith("data:image/"));
  const initial = $derived(nick.trim().charAt(0).toUpperCase() || "?");
  const hue = $derived(HUE_TEXT[hueFor(seed || nick)]);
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
    class="chip shrink-0 rounded-full! font-semibold {hue}"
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
