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
  // a disk with an arrow going into it
  installer: tile(
    gradient('#4f8cff', '#2350d6'),
    `<rect x="26" y="70" width="76" height="28" rx="8" fill="#e8f0ff"/><circle cx="88" cy="84" r="5" fill="#2f63e8"/>` +
      `<path d="M64 26v32" stroke="#ffffff" stroke-width="10" stroke-linecap="round"/>` +
      `<path d="M48 46l16 16 16-16" fill="none" stroke="#ffffff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>`
  ),
};
