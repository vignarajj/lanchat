<script lang="ts">
  // A person's presence: green when connected, orange when not, with a ring
  // that beats outwards. The ring is stilled for people who ask for less motion.
  let { online, size = 12 }: { online: boolean; size?: number } = $props();
</script>

<span
  class="presence"
  data-state={online ? "online" : "offline"}
  style={`width:${size}px;height:${size}px`}
  role="img"
  aria-label={online ? "Online" : "Offline"}
  title={online ? "Online" : "Offline"}
></span>
