<script lang="ts" module>
  // Hand-drawn 24×24 stroke icons. Inline SVG keeps the bundle offline (no
  // icon font or CDN) and lets every icon inherit `currentColor`.
  const ICONS = {
    chats: '<path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.6L3.5 20.5l1.4-4.8A8.5 8.5 0 1 1 21 11.5z"/>',
    groups:
      '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6.5 6.5-6.5s6.5 2.9 6.5 6.5"/><circle cx="17" cy="9" r="2.5"/><path d="M16.5 13.6c2.8.3 5 2.9 5 6.4"/>',
    people: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/>',
    settings:
      '<path d="M4 6h8M17 6h3M4 12h2M11 12h9M4 18h11M19 18h1"/><circle cx="14.5" cy="6" r="2.25"/><circle cx="8.5" cy="12" r="2.25"/><circle cx="17" cy="18" r="2.25"/>',
    "panel-close": '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16M16 9l-3 3 3 3"/>',
    "panel-open": '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16M13 9l3 3-3 3"/>',
    logout: '<path d="M9 21H5.5A2.5 2.5 0 0 1 3 18.5v-13A2.5 2.5 0 0 1 5.5 3H9"/><path d="M16 17l5-5-5-5M21 12H9"/>',
    game:
      '<rect x="2.5" y="7" width="19" height="11" rx="5"/><path d="M7 10.5v4M5 12.5h4"/><circle cx="15.5" cy="11.5" r="0.6"/><circle cx="17.5" cy="13.8" r="0.6"/>',
    poll:
      '<path d="M4 20V11M10 20V4M16 20v-7M22 20H2"/>',
    pin:
      '<path d="M9 3h6l-1 6 4 4H6l4-4zM12 13v8"/>',
    reply:
      '<path d="M9 7 4 12l5 5M4 12h11a5 5 0 0 1 5 5v1"/>',
    note:
      '<path d="M5 3h10l4 4v14H5zM14 3v5h5M8.5 13h7M8.5 17h5"/>',
    braces:
      '<path d="M8.5 4C6.5 4 6 5 6 7v2.5c0 1.5-1 2.5-2.5 2.5C5 12 6 13 6 14.5V17c0 2 .5 3 2.5 3M15.5 4c2 0 2.5 1 2.5 3v2.5c0 1.500 1 2.500 2.500 2.500-1.500 0-2.500 1-2.500 2.500V17c0 2-.5 3-2.500 3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3.2-3.2a4.5 4.5 0 0 0-6.4-6.4L12 5.6"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3.2 3.2a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2"/>',
    expand: '<path d="M14.5 4H20v5.5M20 4l-6.5 6.5M9.5 20H4v-5.5M4 20l6.5-6.5"/>',
    paperclip:
      '<path d="M20.5 11.5l-8.4 8.4a5.2 5.2 0 0 1-7.4-7.4l8.6-8.6a3.5 3.5 0 0 1 4.9 4.9l-8.6 8.6a1.7 1.7 0 0 1-2.5-2.5l8-8"/>',
    send: '<path d="M12 19.5V5M5.5 11.5 12 5l6.5 6.5"/>',
    back: '<path d="M19 12H5M11.5 18.5 5 12l6.5-6.5"/>',
    download: '<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>',
    devices:
      '<rect x="2.5" y="5" width="12" height="9" rx="1.5"/><path d="M5.5 18h6M8.5 14v4"/><rect x="16.5" y="8" width="5" height="11" rx="1.2"/><path d="M18.5 16.5h1"/>',
    export: '<path d="M12 15V4M7 8.5l5-5 5 5M5 20h14"/>',
    trash:
      '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4.5h6V7"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    check: '<path d="M5 12.5 9.5 17 19 7.5"/>',
    checks: '<path d="M1.5 12.5 6 17l9.5-9.5M11.5 15.5 13 17l9.5-9.5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    timer: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 1.5M10 2.5h4M18.5 6.5l1.5-1.5"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5h.01"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20.5 20.5 16 16"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>',
    monitor: '<rect x="3" y="4" width="18" height="12" rx="2.5"/><path d="M8.5 20h7M12 16v4"/>',
    image:
      '<rect x="3" y="3" width="18" height="18" rx="3.5"/><circle cx="9" cy="9" r="2"/><path d="M21 15.5 16 10.5 5 21"/>',
    file: '<path d="M14 3H7.5A2.5 2.5 0 0 0 5 5.5v13A2.5 2.5 0 0 0 7.5 21h9a2.5 2.5 0 0 0 2.5-2.5V8z"/><path d="M14 3v5h5"/>',
    retry: '<path d="M20 12a8 8 0 1 1-2.4-5.7L20 8.5"/><path d="M20 3.5v5h-5"/>',
    sparkles:
      '<path d="M11 3.5 12.8 8.2 17.5 10 12.8 11.8 11 16.5 9.2 11.8 4.5 10 9.2 8.2z"/><path d="M18.5 15v4M16.5 17h4"/>',
    copy: '<rect x="9" y="9" width="11.5" height="11.5" rx="2.5"/><path d="M5.5 15H5a1.5 1.5 0 0 1-1.5-1.5v-8A2 2 0 0 1 5.5 3.5h8A1.5 1.5 0 0 1 15 5v.5"/>',
    chevron: '<path d="M9 6l6 6-6 6"/>',
    shield: '<path d="M12 3 19 6v5.5c0 4.6-3 7.9-7 9.5-4-1.6-7-4.9-7-9.5V6z"/><path d="M9 12l2.2 2.2L15.5 10"/>',
    wifi: '<path d="M2.5 9a14.5 14.5 0 0 1 19 0M5.5 12.5a10 10 0 0 1 13 0M8.8 15.9a5 5 0 0 1 6.4 0"/><path d="M12 19.5h.01"/>',
    pause: '<path d="M9 5.5v13M15 5.5v13"/>',
    play: '<path d="M7.5 4.5 19 12 7.5 19.5z"/>',
    camera: '<path d="M4 8.5h3L9 5.5h6l2 3h3v10.5H4z"/><circle cx="12" cy="13.5" r="3.5"/>',
    database:
      '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8.5 11V7.5a3.5 3.5 0 0 1 7 0V11"/>',
    zap: '<path d="M13 2.5 4.5 13.5H12l-1 8 8.5-11H12z"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
    smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>',
    keyboard:
      '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M7.5 14h9"/>',
    unlock: '<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8.5 11V7.5a3.5 3.5 0 0 1 6.8-1.2"/>',
    crown: '<path d="M4 18h16M4.5 15 3 7l5 3.5L12 5l4 5.5L21 7l-1.5 8z"/>',
    megaphone: '<path d="M4 10v4a1 1 0 0 0 1 1h2l8 4.5V4.5L7 9H5a1 1 0 0 0-1 1z"/><path d="M18.5 9.5a3.5 3.5 0 0 1 0 5M8 15l1.2 4.5"/>',
    "user-x": '<circle cx="10" cy="8" r="4"/><path d="M3 21c0-3.9 3.1-7 7-7 1.4 0 2.7.4 3.8 1.1M17 15l4 4M21 15l-4 4"/>',
    qr: '<rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1.2"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1.2"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1.2"/><path d="M14 14h2.5v2.5H14zM18.5 14h2M14 18.5v2M17.5 18h3v2.5h-3z"/>',
    bold:
      '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zm0 7h7a3.5 3.5 0 0 1 0 7H7z"/>',
    italic:
      '<path d="M11 5h7M6 19h7M14.5 5l-5 14"/>',
    underline:
      '<path d="M7 4v7a5 5 0 0 0 10 0V4M6 20h12"/>',
    strike:
      '<path d="M4 12h16M16.5 7.5C15.5 5.8 14 5 12 5 9.500 5 8 6.400 8 8.200c0 .7.2 1.3.7 1.8M7.500 16.5C8.5 18.200 10 19 12 19c2.500 0 4-1.400 4-3.200 0-.7-.2-1.300-.7-1.800"/>',
    heading:
      '<path d="M6 5v14M18 5v14M6 12h12"/>',
    list:
      '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
    "list-numbered":
      '<path d="M10 6h10M10 12h10M10 18h10M4 5l1.500-.5V9M3.500 15.500c.5-1.200 2.500-1 2.500.3 0 1-2.500 2.700-2.500 2.700H6"/>',
    quote:
      '<path d="M10 7H5v6h4c0 2-1 3.500-3 4M19 7h-5v6h4c0 2-1 3.500-3 4"/>',
    code:
      '<path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/>',
    "align-left":
      '<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>',
    "align-center":
      '<path d="M4 6h16M7 10h10M4 14h16M7 18h10"/>',
    "align-right":
      '<path d="M4 6h16M10 10h10M4 14h16M10 18h10"/>',
    eraser:
      '<path d="M8 20h12M4.500 15.500l9-9a2 2 0 0 1 2.800 0l3 3a2 2 0 0 1 0 2.800L12 19.500H8z M9.500 10.500l6 6"/>',
    undo:
      '<path d="M9 7L4 12l5 5M4 12h10a6 6 0 0 1 6 6"/>',
    format:
      '<path d="M3 18L8 6l5 12M4.800 14h6.400M21 18v-6.500M21 14.500a3 3 0 1 0 0 .01"/>',
  } as const;

  export type IconName = keyof typeof ICONS;
  export const ICON_MARKUP: Record<IconName, string> = ICONS;
</script>

<script lang="ts">
  let { name, size = 20, stroke = 1.8, class: className = "" }: {
    name: IconName;
    size?: number;
    stroke?: number;
    class?: string;
  } = $props();
</script>

<svg
  xmlns="http://www.w3.org/2000/svg"
  viewBox="0 0 24 24"
  width={size}
  height={size}
  fill="none"
  stroke="currentColor"
  stroke-width={stroke}
  stroke-linecap="round"
  stroke-linejoin="round"
  class="shrink-0 {className}"
  aria-hidden="true"
  focusable="false"
>
  {@html ICON_MARKUP[name]}
</svg>
