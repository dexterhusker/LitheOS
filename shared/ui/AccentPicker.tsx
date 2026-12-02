import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { t, type TranslationKey } from '../i18n';
import { ACCENTS, type AccentChoice } from '../ipc';
import { CheckIcon, PlusIcon } from './icons';

/** #rrggbb -> hue (0-360), saturation and value (0-1). */
export function hexToHsv(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, max ? d / max : 0, max];
}

export function hsvToHex(h: number, s: number, v: number): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255);
  };
  return `#${[f(5), f(3), f(1)].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

export const isHex = (v: string) => /^#[0-9a-f]{6}$/i.test(v);

/**
 * Follows a drag on `window` (pointer capture alone loses drags in the VM, see CLAUDE.md),
 * calling `fn` with the pointer's position inside `el`, from 0 to 1 on each axis.
 */
function dragIn(el: HTMLElement, e: ReactPointerEvent, fn: (x: number, y: number) => void): void {
  e.preventDefault();
  const at = (ev: { clientX: number; clientY: number }) => {
    const r = el.getBoundingClientRect();
    fn(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)));
  };
  at(e);
  const move = (ev: PointerEvent) => at(ev);
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

/** LitheOS's colour picker: saturation/brightness square, hue strip, hex field. */
export function ColorPicker({ value, onChange, onDone }: { value: string; onChange: (hex: string) => void; onDone: () => void }) {
  const [hsv, setHsv] = useState(() => hexToHsv(isHex(value) ? value : '#007aff'));
  const [text, setText] = useState(isHex(value) ? value : '#007aff');
  const square = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [h, s, v] = hsv;
  const hex = hsvToHex(h, s, v);
  // while dragging, the colour is applied ~12 times a second (each change is saved)
  const pending = useRef<string | null>(null);
  const timer = useRef<number | null>(null);
  const emit = (x: string) => {
    pending.current = x;
    if (timer.current !== null) return;
    timer.current = window.setTimeout(() => {
      timer.current = null;
      if (pending.current) onChange(pending.current);
    }, 80);
  };
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);

  const set = (next: [number, number, number]) => {
    setHsv(next);
    const x = hsvToHex(...next);
    setText(x);
    emit(x);
  };

  return (
    <div className="flex w-[240px] flex-col gap-3 rounded-[12px] border border-line bg-popup-solid p-3 shadow-panel">
      <div
        ref={square}
        className="relative h-[150px] touch-none rounded-[8px]"
        style={{ background: `linear-gradient(to top, var(--lithe-picker-black), transparent), linear-gradient(to right, var(--lithe-picker-white), hsl(${h} 100% 50%))` }}
        onPointerDown={(e) => dragIn(square.current!, e, (x, y) => set([h, x, 1 - y]))}
      >
        <span
          className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--lithe-picker-white)] shadow-panel"
          style={{ left: `${s * 100}%`, top: `${(1 - v) * 100}%`, background: hex }}
        />
      </div>
      <div
        ref={strip}
        className="relative h-3 touch-none rounded-full"
        style={{ background: 'var(--lithe-rainbow-strip)' }}
        onPointerDown={(e) => dragIn(strip.current!, e, (x) => set([x * 360, s, v]))}
      >
        <span
          className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--lithe-picker-white)] shadow-panel"
          style={{ left: `${(h / 360) * 100}%`, background: `hsl(${h} 100% 50%)` }}
        />
      </div>
      <div className="flex items-center gap-2">
        <span className="h-7 w-7 shrink-0 rounded-full border border-line-strong" style={{ background: hex }} />
        <input
          value={text}
          spellCheck={false}
          aria-label={t('accent.custom.hex')}
          onChange={(e) => {
            const x = e.target.value.trim();
            setText(x);
            const full = x.startsWith('#') ? x : `#${x}`;
            if (isHex(full)) {
              setHsv(hexToHsv(full));
              onChange(full.toLowerCase());
            }
          }}
          className="h-7 min-w-0 flex-1 rounded-[6px] border border-line-strong bg-field px-2 font-mono text-[12px] text-text outline-none"
        />
        <button type="button" onClick={onDone} className="h-7 rounded-[6px] bg-accent px-3 text-[12px] font-medium text-on-accent">
          {t('common.ok')}
        </button>
      </div>
    </div>
  );
}

/**
 * The accent colour: the presets, and a rainbow "+" that opens the colour picker for any
 * colour (Settings → Personalisation, the installer's Look tab).
 */
export function AccentPicker({ value, onChange }: { value: AccentChoice; onChange: (v: AccentChoice) => void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const custom = isHex(value);

  // a click elsewhere closes the picker
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  const ring = (on: boolean) => (on ? 'ring-2 ring-[var(--lithe-focus-ring)] ring-offset-2 ring-offset-[var(--lithe-surface-solid)]' : '');
  return (
    <div ref={wrap} className="relative flex flex-wrap gap-2" role="radiogroup" aria-label={t('settings.personal.accent')}>
      {ACCENTS.map((a) => (
        <button
          key={a}
          type="button"
          role="radio"
          aria-checked={value === a}
          aria-label={t(`accent.${a}` as TranslationKey)}
          data-tip={t(`accent.${a}` as TranslationKey)}
          onClick={() => onChange(a)}
          className={`flex h-6 w-6 items-center justify-center rounded-full border border-line-strong text-on-tile ${ring(value === a)}`}
          style={{ background: `var(--lithe-swatch-${a})` }}
        >
          {value === a && <CheckIcon size={12} />}
        </button>
      ))}
      <button
        type="button"
        role="radio"
        aria-checked={custom}
        aria-label={t('accent.custom')}
        data-tip={t('accent.custom')}
        onClick={() => setOpen((o) => !o)}
        className={`flex h-6 w-6 items-center justify-center rounded-full border border-line-strong text-on-tile ${ring(custom)}`}
        style={{ background: custom ? value : 'var(--lithe-rainbow)' }}
      >
        {custom ? <CheckIcon size={12} /> : <PlusIcon size={12} />}
      </button>
      {open && (
        <div className="absolute right-0 top-8 z-30">
          <ColorPicker value={custom ? value : '#007aff'} onChange={(hex) => onChange(hex as AccentChoice)} onDone={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}
