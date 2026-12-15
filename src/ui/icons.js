// UI glyphs (SF-Symbols-like strokes) and glossy app tile icons (image 2 style).

const S = (p, extra = '') =>
  `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${p}</svg>`;

export const ic = {
  close: S('<path d="M6 6l12 12M18 6L6 18"/>'),
  plus: S('<path d="M12 5v14M5 12h14"/>'),
  minus: S('<path d="M5 12h14"/>'),
  check: S('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  chevL: S('<path d="M15 5l-7 7 7 7"/>'),
  chevR: S('<path d="M9 5l7 7-7 7"/>'),
  chevD: S('<path d="M5 9l7 7 7-7"/>'),
  mic: S('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>'),
  micOff: S('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M4 4l16 16"/>'),
  camera: S('<path d="M3.5 8.5A2 2 0 0 1 5.5 6.5h2l1.6-2h5.8l1.6 2h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.6"/>'),
  cameraOff: S('<path d="M3.5 8.5A2 2 0 0 1 5.5 6.5h2l1.6-2h5.8l1.6 2h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><path d="M4 4l16 16"/>'),
  hand: S('<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v8.5c0 3.6-2.6 6.5-6 6.5-2.2 0-3.6-.9-4.9-2.6L3.6 14.6a1.6 1.6 0 0 1 2.4-2.1L8 14.5"/>'),
  pointer: S('<path d="M6 3.5l12 7.2-5.3 1.3 3.1 6.3-2.4 1.2-3.1-6.3L6 17z"/>'),
  touch: S('<path d="M9.5 11V5.8a1.6 1.6 0 0 1 3.2 0V11l3.9.8a2 2 0 0 1 1.6 2.2l-.6 4.5A3 3 0 0 1 14.6 21h-3.3a3 3 0 0 1-2.4-1.2l-3.2-4.3a1.5 1.5 0 0 1 2.2-2L9.5 15"/><path d="M6.4 6.8a5 5 0 0 1 9.4-1.4" opacity=".55"/>'),
  sparkle: S('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.7 1.8L21.5 18.5l-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z"/>'),
  gear: S('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  play: S('<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>'),
  pause: S('<rect x="7" y="5" width="3.5" height="14" rx="1" fill="currentColor"/><rect x="13.5" y="5" width="3.5" height="14" rx="1" fill="currentColor"/>'),
  stop: S('<rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor"/>'),
  record: S('<circle cx="12" cy="12" r="6" fill="currentColor"/>'),
  undo: S('<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
  redo: S('<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>'),
  trash: S('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4.5h6V7"/>'),
  search: S('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>'),
  download: S('<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>'),
  upload: S('<path d="M12 20V9M7 13.5l5-5 5 5M5 4h14"/>'),
  save: S('<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>'),
  brush: S('<path d="M14.5 4.5l5 5-8 8-5-5z"/><path d="M6.5 12.5C4 13 3.5 16 3 20c4-.5 7-1 7.5-3.5"/>'),
  eraser: S('<path d="M8 20h12M5.5 14.5l8.6-8.6a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L11 19H8z"/>'),
  cube: S('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12L4 7.5M12 12v9"/>'),
  sphere: S('<circle cx="12" cy="12" r="8"/><ellipse cx="12" cy="12" rx="8" ry="3.2"/>'),
  cylinder: S('<ellipse cx="12" cy="6" rx="7" ry="2.6"/><path d="M5 6v12c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6V6"/>'),
  torus: S('<ellipse cx="12" cy="12" rx="9" ry="5.5"/><ellipse cx="12" cy="11.4" rx="3.8" ry="1.8"/>'),
  cone: S('<path d="M12 3L5 18c0 1.5 3.1 2.6 7 2.6s7-1.1 7-2.6z"/><path d="M5 18c0-1.4 3.1-2.6 7-2.6s7 1.2 7 2.6"/>'),
  pyramid: S('<path d="M12 3L3.5 18 12 21l8.5-3z"/><path d="M12 3v18"/>'),
  move: S('<path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/>'),
  rotate: S('<path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v5h-5"/>'),
  scale: S('<path d="M4 20l7-7M4 20v-5M4 20h5M20 4l-7 7M20 4v5M20 4h-5"/>'),
  copy: S('<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'),
  image: S('<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="M20.5 16l-4.5-4.5L6 19.5"/>'),
  music: S('<path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>'),
  drum: S('<ellipse cx="12" cy="8" rx="8" ry="3"/><path d="M4 8v8c0 1.7 3.6 3 8 3s8-1.3 8-3V8M8 4l3 3M16 4l-3 3"/>'),
  wave: S('<path d="M2 12c2-6 4-6 6 0s4 6 6 0 4-6 6 0 2 0 2 0"/>'),
  timer: S('<circle cx="12" cy="13.5" r="7.5"/><path d="M12 13.5V9.5M9.5 2.5h5M12 2.5v3.5M18.5 6.5l1.5-1.5"/>'),
  note: S('<path d="M6 3.5h9l4 4v13H6z"/><path d="M14.5 3.5v4.5H19M9 12h7M9 16h5"/>'),
  wand: S('<path d="M4 20L15 9M13.5 7.5l3 3"/><path d="M18 2.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8zM8 3.5l.5 1.3 1.3.5-1.3.5L8 7.1l-.5-1.3-1.3-.5 1.3-.5z" fill="currentColor"/>'),
  eye: S('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>'),
  bolt: S('<path d="M13 2.5L5 13.5h6l-1 8 8-11h-6z"/>'),
  sun: S('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>'),
  volume: S('<path d="M4 9.5h3.5L12 5.5v13L7.5 14.5H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>'),
  info: S('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.1"/>'),
  key: S('<circle cx="8" cy="15" r="4.5"/><path d="M11.2 11.8L20 3M16.5 6.5l2.5 2.5M14.5 8.5l2 2"/>'),
  link: S('<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>'),
  grid: S('<rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/>'),
  palette: S('<path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-1 2-2 0-1.5-1.5-1.8-1.5-3.2 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4C21 6.4 17 3 12 3z"/><circle cx="7.5" cy="11" r="1.2" fill="currentColor"/><circle cx="10" cy="7" r="1.2" fill="currentColor"/><circle cx="15" cy="7" r="1.2" fill="currentColor"/>'),
  keyboard: S('<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6 10h.1M9.5 10h.1M13 10h.1M16.5 10h.1M7.5 14h9"/>'),
  send: S('<path d="M12 19V5M5.5 11.5L12 5l6.5 6.5"/>'),
  refresh: S('<path d="M20 11a8 8 0 0 0-14.6-4.5M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5M20 20v-4h-4"/>'),
  list: S('<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.1M4.5 12h.1M4.5 18h.1"/>'),
  star: S('<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z"/>'),
  layers: S('<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>'),
  flip: S('<path d="M12 3v18M8 7l-4 5 4 5M16 7l4 5-4 5"/>'),
  type: S('<path d="M5 6V4.5h14V6M12 4.5v15M9 19.5h6"/>'),
  globe: S('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>'),
  lock: S('<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>'),
  expand: S('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  home: S('<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>'),
  clap: S('<path d="M8.5 13.5l4-7a1.6 1.6 0 0 1 2.8 1.6l-3 5.2M10.5 10l2.6-4.5a1.6 1.6 0 0 1 2.8 1.6L13 12M7 11l2.3-4a1.6 1.6 0 0 1 2.8 1.6"/><path d="M15.5 9.5a1.6 1.6 0 0 1 2.8 1.6l-2.5 4.4a6 6 0 0 1-8.2 2.2 6 6 0 0 1-2.4-7.7L7 7.5M19.5 3.5l-1 1.5M21.5 7l-1.8.4M16 2.5l-.2 1.8"/>'),
};

// ---------- App tile icons (glossy glyph on a dark squircle) ----------
let gid = 0;
const G = () => `g${++gid}`;

const glyphs = {
  assistant: () => {
    const a = G(), f = G();
    return `<defs><radialGradient id="${a}" cx="50%" cy="72%" r="55%"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".35" stop-color="#e8ecff" stop-opacity=".35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient><filter id="${f}" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="1.6"/></filter></defs>
    <ellipse cx="32" cy="40" rx="24" ry="16" fill="url(#${a})" opacity=".55"/>
    <path d="M32 44C24 42 15 37 11 24M32 44c8-2 17-7 21-20" stroke="#fff" stroke-width="2.6" fill="none" filter="url(#${f})" opacity=".9"/>
    <path d="M32 44C24 42 15 37 11 24M32 44c8-2 17-7 21-20" stroke="#fff" stroke-width="1.1" fill="none"/>
    <circle cx="32" cy="44" r="3.4" fill="#fff" filter="url(#${f})"/><circle cx="32" cy="44" r="1.6" fill="#fff"/>`;
  },
  studio: () => {
    const a = G(), b = G(), c = G();
    return `<defs><linearGradient id="${a}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff6b6b"/><stop offset="1" stop-color="#e0243c"/></linearGradient><linearGradient id="${b}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c81d34"/><stop offset="1" stop-color="#8e1023"/></linearGradient><linearGradient id="${c}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
    <path d="M32 26l20 9-20 9-20-9z" fill="url(#${b})" transform="translate(0 6)"/>
    <path d="M32 26l20 9-20 9-20-9z" fill="#b5172d" transform="translate(0 3)"/>
    <path d="M32 12l20 11-20 11-20-11z" fill="url(#${a})"/>
    <path d="M32 12l20 11-20 11-20-11z" fill="url(#${c})"/>
    <path d="M14 52h36" stroke="#ff4d5e" stroke-width="1.6" opacity=".9"/><circle cx="20" cy="52" r="2.6" fill="#ff8a95"/><circle cx="32" cy="52" r="2.6" fill="#ff4d5e"/><circle cx="44" cy="52" r="2.6" fill="#ff8a95"/>`;
  },
  draw: () => {
    const a = G(), b = G();
    return `<defs><linearGradient id="${a}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffd36b"/><stop offset=".55" stop-color="#ff9a1f"/><stop offset="1" stop-color="#e86a00"/></linearGradient><linearGradient id="${b}" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity=".7"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
    <path d="M46 9l9 9-27 27-12 3 3-12z" fill="url(#${a})"/>
    <path d="M46 9l9 9-4 4-9-9z" fill="#ffe3a3"/>
    <path d="M19 36l9 9-12 3z" fill="#6b3a00"/>
    <path d="M44 14l-23 23" stroke="url(#${b})" stroke-width="2.2"/>
    <path d="M10 55c8-3 18-3 28-1" stroke="#ff9a1f" stroke-width="2.4" fill="none" opacity=".85"/>`;
  },
  music: () => {
    const a = G(), b = G();
    return `<defs><radialGradient id="${a}" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#cfe0ff"/><stop offset=".55" stop-color="#6f9cf2"/><stop offset="1" stop-color="#2f56c8"/></radialGradient><linearGradient id="${b}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".8"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
    <circle cx="32" cy="32" r="21" fill="url(#${a})"/>
    <circle cx="32" cy="32" r="21" fill="none" stroke="url(#${b})" stroke-width="2"/>
    <circle cx="32" cy="32" r="12" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="1"/>
    <circle cx="32" cy="32" r="5.5" fill="#0d1a3a"/><circle cx="32" cy="32" r="1.6" fill="#9ec0ff"/>`;
  },
  notes: () => {
    const a = G(), b = G();
    return `<defs><linearGradient id="${a}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe066"/><stop offset="1" stop-color="#ffb000"/></linearGradient><linearGradient id="${b}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f7f4ea"/><stop offset="1" stop-color="#d9d4c3"/></linearGradient></defs>
    <rect x="13" y="10" width="38" height="44" rx="7" fill="url(#${b})"/>
    <path d="M13 17a7 7 0 0 1 7-7h24a7 7 0 0 1 7 7v4H13z" fill="url(#${a})"/>
    <path d="M20 31h24M20 38h24M20 45h15" stroke="#a7a08a" stroke-width="2.2" stroke-linecap="round"/>`;
  },
  photos: () => {
    const a = G();
    const petals = ['#ff9f0a', '#ffd60a', '#30d158', '#64d2ff', '#0a84ff', '#5e5ce6', '#bf5af2', '#ff375f'];
    return `<defs><radialGradient id="${a}" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#fff" stop-opacity=".6"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
    ${petals.map((c, i) => `<ellipse cx="32" cy="20" rx="6.5" ry="11" fill="${c}" opacity=".88" transform="rotate(${i * 45} 32 32)" style="mix-blend-mode:screen"/>`).join('')}
    <circle cx="32" cy="32" r="9" fill="url(#${a})"/>`;
  },
  timer: () => {
    const a = G();
    return `<defs><linearGradient id="${a}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5df2a6"/><stop offset="1" stop-color="#00b39b"/></linearGradient></defs>
    <circle cx="32" cy="35" r="18" fill="none" stroke="url(#${a})" stroke-width="5"/>
    <path d="M32 35V24" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/><path d="M32 35l7 5" stroke="#5df2a6" stroke-width="3" stroke-linecap="round"/>
    <rect x="27" y="9" width="10" height="5" rx="2" fill="url(#${a})"/><circle cx="32" cy="35" r="2.6" fill="#fff"/>`;
  },
  customize: () => {
    const a = G(), b = G();
    return `<defs><linearGradient id="${a}" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#c4643f"/><stop offset="1" stop-color="#ffb38a"/></linearGradient><radialGradient id="${b}" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#ffcfb5" stop-opacity="0"/></radialGradient></defs>
    <path d="M14 50l24-24" stroke="url(#${a})" stroke-width="6" stroke-linecap="round"/>
    <path d="M36 28l4-4" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".9"/>
    <path d="M45 9l2.4 6.6L54 18l-6.6 2.4L45 27l-2.4-6.6L36 18l6.6-2.4z" fill="#ffd2bd"/>
    <circle cx="45" cy="18" r="9" fill="url(#${b})" opacity=".55"/>
    <path d="M22 14l1.2 3.3 3.3 1.2-3.3 1.2L22 23l-1.2-3.3-3.3-1.2 3.3-1.2z" fill="#ff9d76"/>
    <path d="M52 38l1 2.6 2.6 1-2.6 1-1 2.6-1-2.6-2.6-1 2.6-1z" fill="#ffb38a"/>`;
  },
  gestures: () => {
    const a = G();
    return `<defs><linearGradient id="${a}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8fe3ff"/><stop offset="1" stop-color="#0a84ff"/></linearGradient></defs>
    <path d="M24 34V16a3.2 3.2 0 0 1 6.4 0v14M30.4 29V12.5a3.2 3.2 0 0 1 6.4 0V29M36.8 29.5V16a3.2 3.2 0 0 1 6.4 0v18.5c0 9-6 15.5-14 15.5-5 0-8.2-2-11-5.8l-6.8-9.6a3.4 3.4 0 0 1 5.3-4.3L24 35" fill="none" stroke="url(#${a})" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="51" cy="12" r="3" fill="#8fe3ff"/><circle cx="51" cy="12" r="7" fill="none" stroke="#8fe3ff" stroke-opacity=".45" stroke-width="1.5"/>`;
  },
  settings: () => {
    const a = G(), b = G();
    const teeth = Array.from({ length: 10 }, (_, i) => `<rect x="29" y="9" width="6" height="9" rx="1.6" fill="url(#${a})" transform="rotate(${i * 36} 32 32)"/>`).join('');
    return `<defs><linearGradient id="${a}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f2f2f7"/><stop offset="1" stop-color="#8e8e93"/></linearGradient><radialGradient id="${b}" cx="50%" cy="40%" r="60%"><stop offset="0" stop-color="#3a3a3c"/><stop offset="1" stop-color="#1c1c1e"/></radialGradient></defs>
    ${teeth}<circle cx="32" cy="32" r="17" fill="url(#${a})"/><circle cx="32" cy="32" r="8" fill="url(#${b})"/>`;
  },
  tutorial: () => {
    const a = G();
    return `<defs><linearGradient id="${a}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7fdcff"/><stop offset="1" stop-color="#2d6bff"/></linearGradient></defs>
    <circle cx="32" cy="32" r="20" fill="none" stroke="url(#${a})" stroke-width="4"/>
    <path d="M32 18l5 14-5 14-5-14z" fill="#e9eefc"/><path d="M32 18l5 14h-10z" fill="#ff453a"/>
    <circle cx="32" cy="32" r="2.4" fill="#1c1c1e"/>`;
  },
  generic: (color = '#0a84ff', letter = '?') =>
    `<circle cx="32" cy="32" r="19" fill="${color}" opacity=".9"/><text x="32" y="39.5" text-anchor="middle" font-size="22" font-weight="700" font-family="-apple-system,system-ui,sans-serif" fill="#fff">${letter}</text>`,
};

/** Returns markup for an app tile (dark squircle + colored rim + glossy glyph). */
export function appTile(id, color = '#0a84ff', custom) {
  let glyph;
  if (custom) glyph = custom;
  else glyph = (glyphs[id] || (() => glyphs.generic(color, (id[0] || '?').toUpperCase())))();
  return `<span class="tile" style="--tc:${color}"><svg viewBox="0 0 64 64" aria-hidden="true">${glyph}</svg></span>`;
}

export const glyphFor = (id) => glyphs[id];
