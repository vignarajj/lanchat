<script lang="ts">
  import Icon from "./Icon.svelte";
  import { brand } from "./brand.svelte.ts";

  let { px = 36 }: { px?: number } = $props();
</script>

{#if brand.logo}
  <img src={brand.logo} alt="" width={px} height={px} class="shrink-0 rounded-[30%] object-contain" style={`width:${px}px;height:${px}px`} />
{:else}
  <span
    class="grid shrink-0 place-items-center rounded-[30%] bg-accent text-accent-ink shadow-sm"
    style={`width:${px}px;height:${px}px`}
    aria-hidden="true"
  >
    <Icon name="wifi" size={Math.round(px * 0.56)} stroke={2.1} />
  </span>
{/if}
