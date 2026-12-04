<script lang="ts">
  let { avatar = "", nick = "?", px = 40 }: { avatar?: string; nick?: string; px?: number } = $props();
  const isImage = $derived(avatar.startsWith("data:image/"));
  const initial = $derived(nick.trim().charAt(0).toUpperCase() || "?");
</script>

{#if isImage}
  <img
    src={avatar}
    alt=""
    class="shrink-0 rounded-full object-cover"
    style={`width:${px}px;height:${px}px`}
  />
{:else}
  <span
    class="grid shrink-0 place-items-center rounded-full bg-surface-2 text-lg"
    style={`width:${px}px;height:${px}px;font-size:${Math.round(px * 0.45)}px`}
    aria-hidden="true">{avatar || initial}</span
  >
{/if}