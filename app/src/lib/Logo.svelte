<script lang="ts">
  import Icon from "./Icon.svelte";

  let { px = 36 }: { px?: number } = $props();
</script>

<span
  class="grid shrink-0 place-items-center rounded-[30%] bg-accent text-accent-ink shadow-sm"
  style={`width:${px}px;height:${px}px`}
  aria-hidden="true"
>
  <Icon name="wifi" size={Math.round(px * 0.56)} stroke={2.1} />
</span>
