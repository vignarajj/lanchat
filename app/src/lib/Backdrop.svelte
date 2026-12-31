<script lang="ts">
  let { quiet }: { quiet: boolean } = $props();
</script>

<!-- Decorative routes sit behind the whole app, outside its scroll containers. -->
<div class="backdrop-art" class:quiet aria-hidden="true">
  <svg class="route left" viewBox="0 0 420 760" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
    <path class="trail" d="M-12 45C225 28 274 226 132 309S56 593 224 548Q366 508 434 676"/>
    <g class="float">
      <g transform="translate(185 167) rotate(-12)" stroke-width="3">
        <path class="tile" d="M-40-11Q-40-30-21-30H20Q40-30 40-10V9Q40 28 20 28H-6L-27 42L-24 28Q-40 27-40 10Z"/>
        <g fill="currentColor" stroke="none">
          <circle cx="-15" r="4"/><circle r="4"/><circle cx="15" r="4"/>
        </g>
      </g>
    </g>
    <circle class="node" cx="65" cy="383" r="6"/>
    <g class="float later">
      <g transform="translate(233 542) rotate(12)" stroke-width="2.5">
        <rect class="tile" x="-28" y="-20" width="56" height="40" rx="9"/>
        <path d="M-25-14L-5 1Q0 5 5 1L25-14"/>
      </g>
    </g>
    <path stroke-width="2.5" d="M282 94v16m-8-8h16M96 630v10m-5-5h10"/>
    <circle class="node" cx="365" cy="588" r="4"/>
  </svg>
  <svg class="route right" viewBox="0 0 420 760" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
    <path class="trail" d="M435 710C138 806 78 581 242 491C456 375 317 171 150 255C15 323-82 205 22 34"/>
    <circle class="node" cx="248" cy="226" r="5"/>
    <circle class="node" cx="346" cy="365" r="7"/>
    <g class="float later">
      <g transform="translate(131 261) rotate(8)" stroke-width="3">
        <path class="tile" d="M-42-4L34-37L17 34L-5 15L-18 29L-19 5Z"/>
        <path d="M-19 5L34-37L-5 15"/>
      </g>
    </g>
    <g class="float">
      <g transform="translate(179 549) rotate(-9)" stroke-width="3">
        <path class="tile" d="M-34 0A34 29 0 1 1 27 18L32 34L12 27A34 29 0 0 1-34 0Z"/>
        <path d="M-17 0l7 8L4-7M-3 4l4 4L16-7"/>
      </g>
    </g>
    <path stroke-width="2.5" d="M80 426v14m-7-7h14M293 601v18m-9-9h18"/>
  </svg>
</div>

<style>
  .backdrop-art {
    position: fixed;
    inset: 0;
    z-index: -1;
    overflow: hidden;
    pointer-events: none;
    --mint: color-mix(in srgb, var(--primary), var(--workspace-selection) 40%);
    --violet: color-mix(in srgb, var(--workspace-selection), var(--primary) 55%);
    background:
      radial-gradient(ellipse 55% 82% at 4% 22%, color-mix(in srgb, var(--mint) 20%, transparent), transparent),
      radial-gradient(ellipse 54% 78% at 97% 78%, color-mix(in srgb, var(--violet) 21%, transparent), transparent);
  }
  .route {
    position: absolute;
    top: 50%;
    translate: 0 -50%;
    width: clamp(260px, 31vw, 680px);
    opacity: .58;
    overflow: visible;
  }
  .left { left: 0; color: var(--mint); }
  .right { right: 0; color: var(--violet); }
  .trail { stroke-width: 2; stroke-dasharray: 2 9; opacity: .6; }
  .node { fill: currentColor; stroke: var(--color-surface-0); stroke-width: 3; }
  .tile { fill: color-mix(in srgb, currentColor 12%, var(--color-surface-0)); }
  .quiet { opacity: .21; }
  .quiet .route { width: min(26vw, 380px); }
  .quiet .left { top: 30%; }
  .quiet .right { top: 66%; }
  @media (min-width: 64rem) {
    .quiet { left: 23rem; }
    .quiet .left { left: -6%; }
  }
  @media (max-width: 55rem) {
    .route { width: 260px; }
    .left { left: -72px; top: 23%; }
    .right { right: -80px; top: 78%; }
    .quiet .route { width: 210px; }
  }
  @media (max-width: 35rem) {
    .left { top: 17%; left: -56px; width: 205px; }
    .right { top: 83%; right: -69px; width: 205px; }
    .route { opacity: .42; }
  }
  @media (prefers-reduced-motion: no-preference) {
    :global(html[data-motion="on"]) .float { animation: drift 7s ease-in-out infinite alternate; }
    :global(html[data-motion="on"]) .later { animation-delay: -5s; animation-duration: 9s; }
    :global(html[data-motion="on"]) .right .float { animation-direction: alternate-reverse; }
    :global(html[data-motion="on"]) .node { animation: signal 3.5s ease-in-out infinite alternate; }
  }
  @keyframes drift {
    from { transform: translate(-5px, 10px); }
    to { transform: translate(7px, -12px); }
  }
  @keyframes signal { from { opacity: .35; } to { opacity: 1; } }
  @media (forced-colors: active), print { .backdrop-art { display: none; } }
</style>
