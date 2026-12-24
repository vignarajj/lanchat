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
  const initials = $derived(nick.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join("").toUpperCase() || "?");
  const palette = ["#aadeff", "#e0c2fc", "#a6ecc5", "#ffbfac", "#f6d78d", "#c6cdff"];
  const tint = $derived(palette[Array.from(nick).reduce((n, c) => n + (c.codePointAt(0) ?? 0), 0) % palette.length]);
</script>

{#if isImage}
  <img
    src={avatar}
    alt=""
    class="person-tile shrink-0 rounded-full object-cover ring-1 ring-line"
    style={`width:${px}px;height:${px}px`}
  />
{:else}
  <span
    class="person-tile grid shrink-0 place-items-center rounded-full border border-line-strong bg-surface-2 font-semibold text-ink"
    class:initials={!avatar && !icon}
    style:--avatar-tint={tint}
    style={`width:${px}px;height:${px}px;font-size:${Math.round(px * (avatar ? 0.5 : initials.length > 1 ? 0.36 : 0.43))}px`}
    aria-hidden="true"
  >
    {#if icon}
      <Icon name={icon} size={Math.round(px * 0.48)} />
    {:else}
      {avatar || initials}
    {/if}
  </span>
{/if}
