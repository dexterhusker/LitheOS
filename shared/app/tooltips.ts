import type { TipPlacement } from '../ipc';

/**
 * Tooltips for every page (started by mount()): hovering an element with `data-tip` for a
 * moment shows LitheOS's tooltip window next to it. A `title` attribute is turned into
 * `data-tip` on first hover, so Chromium's own (unstyled) tooltip never appears. Once a tip
 * was shown, moving to the next element shows its tip at once (like macOS).
 *
 * `data-tip-placement="above|left|right"` chooses the side (default: below).
 */

const DELAY_MS = 550;
/** After a tip hides, the next one shows without delay for this long. */
const WARM_MS = 400;

export function startTooltips(): void {
  const lithe = window.lithe;
  if (!lithe) return;
  let current: Element | null = null;
  let timer: number | null = null;
  let shown = false;
  let hiddenAt = 0;

  const textOf = (el: Element): string | null => {
    const title = el.getAttribute('title');
    if (title) {
      el.setAttribute('data-tip', title);
      el.removeAttribute('title');
    }
    return el.getAttribute('data-tip');
  };

  const show = () => {
    timer = null;
    if (!current || !current.isConnected) return;
    const text = textOf(current);
    if (!text) return;
    const r = current.getBoundingClientRect();
    const p = current.getAttribute('data-tip-placement');
    const placement: TipPlacement = p === 'above' || p === 'left' || p === 'right' ? p : 'below';
    lithe.shell.tip(text, { x: r.x, y: r.y, width: r.width, height: r.height }, placement);
    shown = true;
  };

  const hide = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
    current = null;
    if (shown) {
      shown = false;
      hiddenAt = Date.now();
      lithe.shell.tip(null);
    }
  };

  document.addEventListener(
    'pointerover',
    (e) => {
      const el = (e.target as Element | null)?.closest?.('[data-tip],[title]') ?? null;
      if (el === current) return;
      const warm = shown || Date.now() - hiddenAt < WARM_MS;
      hide();
      if (!el || !textOf(el)) return;
      current = el;
      if (warm) show();
      else timer = window.setTimeout(show, DELAY_MS);
    },
    true
  );
  document.addEventListener(
    'pointerout',
    (e) => {
      if (!current) return;
      const to = e.relatedTarget as Node | null;
      if (to && current.contains(to)) return;
      hide();
    },
    true
  );
  // anything the user does hides it
  for (const ev of ['pointerdown', 'wheel', 'keydown'] as const) {
    document.addEventListener(
      ev,
      () => {
        hide();
        hiddenAt = 0; // no warm start after a click
      },
      true
    );
  }
  window.addEventListener('blur', hide);
  document.addEventListener('mouseleave', hide);
}
