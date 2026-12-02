/**
 * Icons of LitheOS's own apps: rounded tiles like the other app icons (artwork, so their colours
 * are part of the picture, not UI colours). Served as data: URLs.
 */

const tile = (defs: string, body: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><defs>${defs}</defs>` +
      `<rect x="4" y="4" width="120" height="120" rx="28" fill="url(#bg)"/>${body}</svg>`
  )}`;

const gradient = (a: string, b: string) =>
  `<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;

export const APP_ICONS: Record<string, string> = {
  settings: tile(
    gradient('#a7aab2', '#6c6f77'),
    `<g transform="translate(64 64)" fill="#f4f5f7">` +
      Array.from({ length: 8 }, (_, i) => `<rect x="-7" y="-42" width="14" height="18" rx="4" transform="rotate(${i * 45})"/>`).join('') +
      `<circle r="30"/><circle r="13" fill="#7d8088"/></g>`
  ),
  files: tile(
    gradient('#5ac8fa', '#1a7fe0'),
    `<path d="M26 40a8 8 0 0 1 8-8h18l8 8h34a8 8 0 0 1 8 8v42a8 8 0 0 1-8 8H34a8 8 0 0 1-8-8z" fill="#d8efff"/>` +
      `<path d="M26 52a6 6 0 0 1 6-6h64a6 6 0 0 1 6 6v38a8 8 0 0 1-8 8H34a8 8 0 0 1-8-8z" fill="#ffffff"/>`
  ),
  terminal: tile(
    gradient('#3a3d44', '#15161a'),
    `<path d="M34 46l20 18-20 18" fill="none" stroke="#5ef08c" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<rect x="62" y="78" width="32" height="9" rx="4.5" fill="#e8eaed"/>`
  ),
  editor: tile(
    gradient('#ffffff', '#e4e6ea'),
    `<g fill="#b9bdc6"><rect x="30" y="34" width="56" height="7" rx="3.5"/><rect x="30" y="50" width="68" height="7" rx="3.5"/>` +
      `<rect x="30" y="66" width="46" height="7" rx="3.5"/><rect x="30" y="82" width="36" height="7" rx="3.5"/></g>` +
      `<path d="M74 94l4-16 26-26 12 12-26 26z" fill="#f7a21b"/><path d="M74 94l4-16 12 12z" fill="#f5d6a0"/>`
  ),
  // IrisAI: a four-pointed spark and a small one
  iris: tile(
    gradient('#2b2d3a', '#0f1016'),
    `<path d="M58 28c4 22 12 30 34 34-22 4-30 12-34 34-4-22-12-30-34-34 22-4 30-12 34-34z" fill="#f4f5f7"/>` +
      `<path d="M94 22c2 10 6 14 16 16-10 2-14 6-16 16-2-10-6-14-16-16 10-2 14-6 16-16z" fill="#8fb4ff"/>`
  ),
  // Notes: a yellow pad with ruled lines
  notes: tile(
    gradient('#ffe27a', '#f7b824'),
    `<rect x="28" y="26" width="72" height="76" rx="10" fill="#fffdf2"/><rect x="28" y="26" width="72" height="16" rx="8" fill="#f2a516"/>` +
      `<g fill="#d9c88a"><rect x="38" y="54" width="52" height="5" rx="2.5"/><rect x="38" y="68" width="52" height="5" rx="2.5"/><rect x="38" y="82" width="32" height="5" rx="2.5"/></g>`
  ),
  // Tasks: a white card with a green tick in a circle
  tasks: tile(
    gradient('#ffffff', '#e6e8ee'),
    `<circle cx="64" cy="64" r="34" fill="#34c759"/>` +
      `<path d="M48 65l11 11 21-23" fill="none" stroke="#ffffff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>`
  ),
  // Monitor: a dark screen with a rising line graph
  monitor: tile(
    gradient('#3b3f4a', '#17181d'),
    `<rect x="24" y="30" width="80" height="68" rx="9" fill="#0d0e11" stroke="#5d6270" stroke-width="3"/>` +
      `<path d="M32 86l16-20 14 10 16-28 14 14" fill="none" stroke="#5ef08c" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`
  ),
  // Preview: a picture with a mountain and sun
  preview: tile(
    gradient('#8ad4ff', '#3d8ef0'),
    `<rect x="26" y="32" width="76" height="64" rx="9" fill="#ffffff"/><circle cx="80" cy="52" r="8" fill="#ffc83d"/>` +
      `<path d="M30 92l22-26 16 18 10-10 18 18z" fill="#4bb38a"/>`
  ),
  // App Store: a bag on a blue tile
  store: tile(
    gradient('#4fc3ff', '#2b6cf3'),
    `<path d="M34 50h60l-5 46a8 8 0 0 1-8 7H47a8 8 0 0 1-8-7z" fill="#ffffff"/>` +
      `<path d="M50 56v-8a14 14 0 0 1 28 0v8" fill="none" stroke="#ffffff" stroke-width="7" stroke-linecap="round"/>` +
      `<path d="M54 72l10 10 12-14" fill="none" stroke="#2b6cf3" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`
  ),
  // a disk with an arrow going into it
  installer: tile(
    gradient('#4f8cff', '#2350d6'),
    `<rect x="26" y="70" width="76" height="28" rx="8" fill="#e8f0ff"/><circle cx="88" cy="84" r="5" fill="#2f63e8"/>` +
      `<path d="M64 26v32" stroke="#ffffff" stroke-width="10" stroke-linecap="round"/>` +
      `<path d="M48 46l16 16 16-16" fill="none" stroke="#ffffff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>`
  ),
};
