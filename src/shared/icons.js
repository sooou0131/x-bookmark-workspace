const paths = {
  pause: '<path d="M8 5v14M16 5v14" stroke-width="3"/>',
  volume: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  volumeOff: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="m16 9.5 5 5m0-5-5 5"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  compress: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  pip: '<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="12" width="7" height="5" rx="1" fill="currentColor" stroke="none"/>',
  replay: '<path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5"/>',
  home: '<path d="M4 10.5 12 4l8 6.5V20h-5.5v-6h-5v6H4z"/>',
  back: '<path d="M19 12H5m6-6-6 6 6 6"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  sort: '<path d="M7 4v16m0 0-3-3m3 3 3-3M17 20V4m0 0-3 3m3-3 3 3"/>',
  sparkle: '<path d="M12 3v18M3 12h18" />',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  user: '<circle cx="12" cy="8.5" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
  bookmarkFill: '<path d="M6.5 4.2h11v15.5L12 16.2l-5.5 3.5z" fill="currentColor"/>',
  media: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="9" r="1.5"/><path d="m4 17 5-5 4 4 3-3 5 5"/>',
  video: '<rect x="3" y="5" width="13" height="14" rx="2"/><path d="m16 10 5-3v10l-5-3"/>',
  play: '<path d="m8 5 11 7-11 7z" fill="currentColor" stroke="none"/>',
  zoom: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5M7 10h6M10 7v6"/>',
  power: '<path d="M12 3v9M6.4 5.6a8 8 0 1 0 11.2 0"/>',
  folder:
    '<path d="M3.3 6.1c0-1 .8-1.8 1.8-1.8h4l1.8 2h7.9c1 0 1.8.8 1.8 1.8v8.7c0 1-.8 1.8-1.8 1.8H5.1c-1 0-1.8-.8-1.8-1.8z"/><path d="M3.4 9h17.2"/>',
  folderOpen:
    '<path d="M3.2 7.6V6c0-1 .8-1.8 1.8-1.8h4l1.8 2H19c.9 0 1.7.8 1.7 1.8"/><path d="M4.8 9h15.7l-1.6 8.4a2 2 0 0 1-2 1.6H4.6a1.6 1.6 0 0 1-1.6-1.9l1.3-6.7A1.5 1.5 0 0 1 4.8 9Z"/>',
  plus: '<path d="M12 4.5v15M4.5 12h15"/>',
  search: '<circle cx="10.6" cy="10.6" r="6.1"/><path d="m15.1 15.1 4.1 4.1"/>',
  grid: '<rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1"/><rect x="14" y="14" width="6.5" height="6.5" rx="1"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.1M4.5 12h.1M4.5 18h.1" stroke-width="3" stroke-linecap="round"/>',
  feed: '<path d="M5 4.5h14v15H5zM8 8h8M8 11.5h8M8 15h5"/>',
  free: '<rect x="3.5" y="4" width="7" height="6" rx="1"/><rect x="13.5" y="12" width="7" height="7" rx="1"/>',
  settings:
    '<path d="M9.6 4.1a2 2 0 0 1 4.8 0l.2.7a2 2 0 0 0 2.5 1.4l.7-.2a2 2 0 0 1 2.4 4.1l-.5.5a2 2 0 0 0 0 2.8l.5.5a2 2 0 0 1-2.4 4.1l-.7-.2a2 2 0 0 0-2.5 1.4l-.2.7a2 2 0 0 1-4.8 0l-.2-.7a2 2 0 0 0-2.5-1.4l-.7.2a2 2 0 0 1-2.4-4.1l.5-.5a2 2 0 0 0 0-2.8l-.5-.5a2 2 0 0 1 2.4-4.1l.7.2a2 2 0 0 0 2.5-1.4z"/><circle cx="12" cy="12" r="3"/>',
  bookmark: '<path d="M6.5 4.2h11v15.5L12 16.2l-5.5 3.5z"/>',
  inbox:
    '<path d="M4.2 5.2h15.6l1.2 9.4v3.2H3v-3.2z"/><path d="M3.2 14h5l1.1 2h5.4l1.1-2h5"/>',
  more: '<circle cx="5" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1" fill="currentColor" stroke="none"/>',
  edit: '<path d="m4.5 16.7-.4 3.2 3.2-.4L19 7.8l-2.8-2.8zM14.5 6.7l2.8 2.8"/>',
  trash:
    '<path d="M5 7h14M9 7V4.5h6V7m2.5 0-.7 12h-9.6L6.5 7M10 10v6M14 10v6"/>',
  copy: '<rect x="8" y="8" width="11" height="11" rx="1.5"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="m4.5 12.2 5 5L19.8 6.8"/>',
  external: '<path d="M13 5h6v6M19 5l-8 8"/><path d="M17 13.5V19H5V7h5.5"/>',
  chevron: '<path d="m9.5 6 6 6-6 6"/>',
  download: '<path d="M12 3.5v11m-4-4 4 4 4-4M4.5 16v3.5h15V16"/>',
  upload: '<path d="M12 15V4m-4 4 4-4 4 4M4.5 16v3.5h15V16"/>',
  arrowUp: '<path d="m6 14 6-6 6 6"/>',
  arrowDown: '<path d="m6 10 6 6 6-6"/>',
  undo: '<path d="M8 8 4 12l4 4M4 12h9a5 5 0 0 1 5 5"/>',
};
export function icon(name, size = 20, extra = "") {
  return `<svg ${extra} width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.folder}</svg>`;
}
let folderGraphicId = 0;
export function folderArt(color = "#368dd6", variant = "classic") {
  const safe = /^#[0-9a-f]{6}$/i.test(color) ? color : "#368dd6";
  if (variant === "outline")
    return `<svg class="folder-art" viewBox="0 0 80 64" aria-hidden="true"><path d="M5 15c0-3 2.5-5 5.5-5h19l5.5 6h34c3 0 5 2 5 5v31c0 3-2 5-5 5H10c-3 0-5-2-5-5z" fill="${safe}" fill-opacity=".14" stroke="${safe}" stroke-width="3" stroke-linejoin="round"/><path d="M6 24h68" fill="none" stroke="${safe}" stroke-width="2" opacity=".7"/></svg>`;
  const id = `xbw-folder-art-${++folderGraphicId}`;
  const tint = (amount) => `#${[1, 3, 5].map((i) => { const n = parseInt(safe.slice(i, i + 2), 16); return Math.round(amount > 0 ? n + (255 - n) * amount : n * (1 + amount)).toString(16).padStart(2, "0"); }).join("")}`;
  // The restrained edge light and front/back sheets are the explicitly
  // requested macOS material exception, not a gradient on UI controls.
  return `<svg class="folder-art" viewBox="0 0 80 64" aria-hidden="true"><defs><linearGradient id="${id}-back" x2="0" y2="1"><stop stop-color="${tint(.35)}"/><stop offset="1" stop-color="${safe}"/></linearGradient><linearGradient id="${id}-front" x2="0" y2="1"><stop stop-color="${tint(.22)}"/><stop offset=".16" stop-color="${tint(.08)}"/><stop offset="1" stop-color="${tint(-.08)}"/></linearGradient></defs><path d="M5 15a5 5 0 0 1 5-5h18.5c1.3 0 2.1.5 3 1.4l4.3 4.5H69a5 5 0 0 1 5 5v30a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5Z" fill="url(#${id}-back)"/><path d="M9 21h62" stroke="${tint(-.15)}" stroke-width="2"/><path d="M4.5 26c-.2-3 2.1-5 5.3-5h60.4c3.2 0 5.5 2 5.3 5l-2.1 24.5c-.3 3.5-2.6 5.5-6 5.5H12.6c-3.4 0-5.7-2-6-5.5Z" fill="url(#${id}-front)" stroke="${tint(-.15)}" stroke-width=".5"/><path d="M9 22.3h62" stroke="white" stroke-opacity=".5" stroke-width="1" stroke-linecap="round"/><path d="m6 27 2 23c.3 2.7 1.6 4.4 4.5 4.4h55" fill="none" stroke="white" stroke-opacity=".14" stroke-width=".7"/></svg>`;
}
export function escapeHTML(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
}
