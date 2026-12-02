import { useEffect, useMemo, useRef, useState } from 'react';
import { useSettings } from '@shared/app/mount';
import { getLanguage, t } from '@shared/i18n';
import type { XkbLayout } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { CheckIcon, CloseIcon, GlobeIcon, KeyboardIcon, SearchIcon } from '@shared/ui/icons';
import { Spinner } from '@shared/ui/Spinner';
import { TextField } from '@shared/ui/TextField';
import dotsData from '@shared/data/worlddots.json';
import { useInstall } from '../InstallerApp';
import { Later, Panel, PanelTitle, Pills, StageTitle } from '../ui';

const lithe = window.lithe;

type City = [name: string, ascii: string, country: string, zone: string, population: number, lat: number, lon: number];
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** 02 — Region & input: language, region and formats, keyboard. */
export function RegionStage() {
  const { tab } = useInstall();
  if (tab === 0) return <LanguageTab />;
  if (tab === 1) return <FormatsTab />;
  return <KeyboardTab />;
}

// ------------------------------------------------------------------ 02.1 language

const LANGUAGES: { code: string; name: string; english: string; ready: boolean }[] = [
  { code: 'en', name: 'English', english: 'English', ready: true },
  { code: 'es', name: 'Español', english: 'Spanish', ready: true },
  { code: 'ca', name: 'Català', english: 'Catalan', ready: true },
  { code: 'fr', name: 'Français', english: 'French', ready: false },
  { code: 'de', name: 'Deutsch', english: 'German', ready: false },
  { code: 'it', name: 'Italiano', english: 'Italian', ready: false },
  { code: 'pt', name: 'Português', english: 'Portuguese', ready: false },
  { code: 'nl', name: 'Nederlands', english: 'Dutch', ready: false },
  { code: 'pl', name: 'Polski', english: 'Polish', ready: false },
  { code: 'tr', name: 'Türkçe', english: 'Turkish', ready: false },
  { code: 'ru', name: 'Русский', english: 'Russian', ready: false },
  { code: 'ja', name: '日本語', english: 'Japanese', ready: false },
  { code: 'ko', name: '한국어', english: 'Korean', ready: false },
  { code: 'zh', name: '中文', english: 'Chinese', ready: false },
];

function LanguageTab() {
  const settings = useSettings();
  return (
    <>
      <StageTitle title={t('inst.region.language.title')} subtitle={t('inst.region.language.subtitle')} />
      <div className="grid grid-cols-2 gap-2">
        {LANGUAGES.map((l) => {
          const active = settings.language === l.code;
          return (
            <button
              key={l.code}
              type="button"
              disabled={!l.ready}
              onClick={() => lithe?.settings.set({ language: l.code as 'en' | 'es' | 'ca' })}
              className={`flex h-12 items-center gap-3 rounded-[12px] border px-4 text-left disabled:cursor-default ${
                active ? 'border-accent bg-selection' : 'border-line bg-surface-solid hover:bg-hover disabled:hover:bg-surface-solid'
              }`}
            >
              <span className={`flex-1 text-[14px] font-medium ${l.ready ? 'text-text' : 'text-muted'}`}>{l.name}</span>
              <span className="text-[12px] text-muted">{l.english}</span>
              {active ? <CheckIcon size={14} className="text-accent" /> : !l.ready ? <Later /> : null}
            </button>
          );
        })}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ 02.2 region & formats

/** The world as dots (one per 2° cell with a town), the chosen city marked. */
function DotMap({ at }: { at: [number, number] | null }) {
  const { cell, cols, rows, dots } = dotsData as { cell: number; cols: number; rows: number; dots: [number, number][] };
  const top = 6; // drop the Arctic rows (84°N and up) and below 60°S
  const shown = rows - top - 15;
  const mark = at ? { x: (at[1] + 180) / cell, y: (90 - at[0]) / cell - top } : null;
  return (
    <svg viewBox={`0 0 ${cols} ${shown}`} className="block h-auto w-full" aria-hidden>
      {dots.map(([x, y]) =>
        y >= top && y < top + shown ? <circle key={`${x},${y}`} cx={x + 0.5} cy={y - top + 0.5} r={0.36} fill="var(--lithe-text-muted)" opacity={0.55} /> : null
      )}
      {mark && (
        <g>
          <circle cx={mark.x} cy={mark.y} r={3} fill="var(--lithe-accent)" opacity={0.25}>
            <animate attributeName="r" values="1.5;4;1.5" dur="2.4s" repeatCount="indefinite" />
          </circle>
          <circle cx={mark.x} cy={mark.y} r={1.1} fill="var(--lithe-accent)" />
        </g>
      )}
    </svg>
  );
}

function FormatsTab() {
  const { s, set } = useInstall();
  const lang = getLanguage();
  const [cities, setCities] = useState<City[] | null>(null);
  const [query, setQuery] = useState('');
  const regions = useMemo(() => new Intl.DisplayNames([lang], { type: 'region' }), [lang]);

  useEffect(() => {
    void import('@shared/data/cities.json').then((m) => setCities(m.default as unknown as City[]));
  }, []);

  // until a city is chosen: the system's time zone
  useEffect(() => {
    if (s.zone || !cities) return;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const c = cities.find((x) => x[3] === zone);
    set({ zone, city: c?.[0] ?? null, cityAt: c ? [c[5], c[6]] : null });
  }, [cities, s.zone]);

  const results = useMemo(() => {
    const q = fold(query.trim());
    if (!cities || q.length < 2) return [];
    const out: City[] = [];
    for (const c of cities) {
      if (fold(c[0]).startsWith(q) || (c[1] && fold(c[1]).startsWith(q))) out.push(c);
      if (out.length >= 8) break;
    }
    return out;
  }, [cities, query]);

  const now = new Date();
  const sample = (() => {
    try {
      const time = now.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit', hour12: !s.clock24, timeZone: s.zone ?? undefined });
      const d = new Intl.DateTimeFormat('en', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: s.zone ?? undefined }).formatToParts(now);
      const part = (k: string) => d.find((p) => p.type === k)?.value ?? '';
      const date = s.dateOrder === 'dmy' ? `${part('day')}/${part('month')}/${part('year')}` : `${part('month')}/${part('day')}/${part('year')}`;
      return `${time} · ${date} · ${s.units === 'metric' ? '21 °C · 12 km' : '70 °F · 7.5 mi'}`;
    } catch {
      return '';
    }
  })();

  return (
    <>
      <StageTitle title={t('inst.region.formats.title')} subtitle={t('inst.region.formats.subtitle')} />
      <Panel className="p-3">
        <div className="relative">
          <div className="mx-auto max-w-[640px]">
            <DotMap at={s.cityAt} />
          </div>
          <div className="absolute left-3 top-3 w-[300px]">
            <TextField
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('settings.time.citySearch')}
              aria-label={t('settings.time.citySearch')}
              leading={<SearchIcon size={14} />}
            />
            {!cities && query.length >= 2 && (
              <p className="mt-1 flex items-center gap-2 text-[12px] text-muted">
                <Spinner /> {t('settings.loading')}
              </p>
            )}
            {results.length > 0 && (
              <div className="mt-1 overflow-hidden rounded-[10px] border border-line bg-popup-solid shadow-panel">
                {results.map((c) => (
                  <button
                    key={`${c[0]}-${c[2]}-${c[5]}`}
                    type="button"
                    onClick={() => {
                      set({ zone: c[3], city: c[0], cityAt: [c[5], c[6]] });
                      setQuery('');
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] hover:bg-hover"
                  >
                    <span className="flex-1 truncate">
                      {c[0]}, {regions.of(c[2]) ?? c[2]}
                    </span>
                    <span className="text-[11px] text-muted">{c[3].replace(/_/g, ' ')}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="mt-2 flex items-center gap-2 px-1 text-[13px]">
          <GlobeIcon size={15} className="text-accent" />
          <span className="font-medium">{s.city ?? '—'}</span>
          <span className="text-muted">{s.zone?.replace(/_/g, ' ')}</span>
        </div>
      </Panel>

      <div className="mt-3 grid grid-cols-3 gap-3">
        <Panel>
          <PanelTitle>{t('inst.region.clock')}</PanelTitle>
          <Pills value={s.clock24 ? '24' : '12'} onChange={(v) => {
              set({ clock24: v === '24' });
              lithe?.settings.set({ time: { clock24: v === '24' } });
            }} options={[{ value: '24', label: '24 h' }, { value: '12', label: '12 h' }]} />
        </Panel>
        <Panel>
          <PanelTitle>{t('inst.region.date')}</PanelTitle>
          <Pills value={s.dateOrder} onChange={(v) => {
              set({ dateOrder: v });
              lithe?.settings.set({ time: { dateFormat: v } });
            }} options={[{ value: 'dmy', label: 'DD/MM/YYYY' }, { value: 'mdy', label: 'MM/DD/YYYY' }]} />
        </Panel>
        <Panel>
          <PanelTitle>{t('inst.region.units')}</PanelTitle>
          <Pills value={s.units} onChange={(v) => {
              set({ units: v });
              lithe?.settings.set({ time: { units: v, temperature: v === 'metric' ? 'c' : 'f' } });
            }} options={[{ value: 'metric', label: '°C · km' }, { value: 'imperial', label: '°F · mi' }]} />
        </Panel>
      </div>
      <p className="mt-3 text-center text-[13px] tabular-nums text-muted">{sample}</p>
    </>
  );
}

// ------------------------------------------------------------------ 02.3 keyboard

const PRESETS: { layout: string; variant: string; label: string }[] = [
  { layout: 'us', variant: '', label: 'English (US)' },
  { layout: 'gb', variant: '', label: 'English (UK)' },
  { layout: 'es', variant: '', label: 'Español' },
  { layout: 'es', variant: 'cat', label: 'Català' },
  { layout: 'fr', variant: '', label: 'Français' },
  { layout: 'de', variant: '', label: 'Deutsch' },
  { layout: 'it', variant: '', label: 'Italiano' },
  { layout: 'pt', variant: '', label: 'Português' },
];

/** Physical keys (KeyboardEvent.code) of a 60% keyboard, with widths in key units. */
const ROWS: [string, number][][] = [
  [['Backquote', 1], ['Digit1', 1], ['Digit2', 1], ['Digit3', 1], ['Digit4', 1], ['Digit5', 1], ['Digit6', 1], ['Digit7', 1], ['Digit8', 1], ['Digit9', 1], ['Digit0', 1], ['Minus', 1], ['Equal', 1], ['Backspace', 2]],
  [['Tab', 1.5], ['KeyQ', 1], ['KeyW', 1], ['KeyE', 1], ['KeyR', 1], ['KeyT', 1], ['KeyY', 1], ['KeyU', 1], ['KeyI', 1], ['KeyO', 1], ['KeyP', 1], ['BracketLeft', 1], ['BracketRight', 1], ['Backslash', 1.5]],
  [['CapsLock', 1.75], ['KeyA', 1], ['KeyS', 1], ['KeyD', 1], ['KeyF', 1], ['KeyG', 1], ['KeyH', 1], ['KeyJ', 1], ['KeyK', 1], ['KeyL', 1], ['Semicolon', 1], ['Quote', 1], ['Enter', 2.25]],
  [['ShiftLeft', 2.25], ['KeyZ', 1], ['KeyX', 1], ['KeyC', 1], ['KeyV', 1], ['KeyB', 1], ['KeyN', 1], ['KeyM', 1], ['Comma', 1], ['Period', 1], ['Slash', 1], ['ShiftRight', 2.75]],
  [['ControlLeft', 1.25], ['MetaLeft', 1.5], ['AltLeft', 1.25], ['Space', 6.25], ['AltRight', 1.25], ['ControlRight', 1.5]],
];
const NAMES: Record<string, string> = {
  Backspace: '⌫', Tab: 'Tab', CapsLock: 'Caps', Enter: '⏎', ShiftLeft: '⇧', ShiftRight: '⇧',
  ControlLeft: 'Ctrl', ControlRight: 'Ctrl', MetaLeft: 'LITHE', AltLeft: 'Alt', AltRight: 'AltGr', Space: '',
};
const US: Record<string, string> = {
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
};
const usLabel = (code: string) =>
  NAMES[code] ?? US[code] ?? (code.startsWith('Key') ? code.slice(3) : code.startsWith('Digit') ? code.slice(5) : code);

function KeyboardTab() {
  const { s, set } = useInstall();
  const [down, setDown] = useState<Set<string>>(new Set());
  /** What each key typed last (the labels follow the chosen layout as you type). */
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [text, setText] = useState('');
  const [more, setMore] = useState(false);

  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      setDown((d) => new Set(d).add(e.code));
      if (e.key.length === 1 && !e.ctrlKey && !e.altKey) setTyped((m) => ({ ...m, [e.code]: e.key.toUpperCase() }));
    };
    const onUp = (e: KeyboardEvent) => setDown((d) => {
      const n = new Set(d);
      n.delete(e.code);
      return n;
    });
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, []);

  const choose = (k: { layout: string; variant: string; label: string }) => {
    set({ keyboard: k });
    setTyped({});
    // applied to this session at once (setxkbmap), so the test field types with it
    lithe?.settings.set({ keyboard: { layouts: [{ layout: k.layout, variant: k.variant }] } });
  };
  const key = `${s.keyboard.layout}:${s.keyboard.variant}`;

  return (
    <>
      <StageTitle title={t('inst.region.keyboard.title')} subtitle={t('inst.region.keyboard.subtitle')} />
      <Panel>
        <PanelTitle icon={<KeyboardIcon size={16} />} extra={<Button onClick={() => setMore(true)}>{t('inst.region.keyboard.more')}</Button>}>
          {s.keyboard.label}
        </PanelTitle>
        <Pills
          value={PRESETS.some((p) => `${p.layout}:${p.variant}` === key) ? key : ''}
          onChange={(v) => choose(PRESETS.find((p) => `${p.layout}:${p.variant}` === v)!)}
          options={PRESETS.map((p) => ({ value: `${p.layout}:${p.variant}`, label: p.label }))}
        />
        <div className="mt-4">
          <TextField value={text} onChange={(e) => setText(e.target.value)} placeholder={t('inst.region.keyboard.test')} aria-label={t('inst.region.keyboard.test')} />
        </div>
        <div className="mt-4 flex flex-col gap-1.5 rounded-[12px] bg-control p-3" aria-hidden>
          {ROWS.map((row, i) => (
            <div key={i} className="flex gap-1.5">
              {row.map(([code, w]) => (
                <span
                  key={code}
                  style={{ flex: w }}
                  className={`flex h-9 items-center justify-center rounded-[6px] border text-[11px] font-medium transition-colors ${
                    down.has(code)
                      ? 'border-accent bg-accent text-on-accent'
                      : code === 'MetaLeft'
                        ? 'border-line-strong bg-surface-solid text-accent'
                        : 'border-line bg-surface-solid text-text'
                  }`}
                >
                  {typed[code] ?? usLabel(code)}
                </span>
              ))}
            </div>
          ))}
        </div>
      </Panel>
      {more && <MoreLayouts onClose={() => setMore(false)} onPick={(k) => { choose(k); setMore(false); }} />}
    </>
  );
}

function MoreLayouts({ onClose, onPick }: { onClose: () => void; onPick: (k: { layout: string; variant: string; label: string }) => void }) {
  const [all, setAll] = useState<XkbLayout[] | null>(null);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    void lithe?.system.keyboardLayouts().then(setAll);
    ref.current?.focus();
  }, []);
  const list = useMemo(() => {
    const f = fold(q.trim());
    return (all ?? []).filter((l) => !f || fold(l.description).includes(f) || l.layout.startsWith(f)).slice(0, 200);
  }, [all, q]);
  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-scrim" onClick={onClose}>
      <div className="flex h-[70%] w-[560px] flex-col overflow-hidden rounded-[14px] border border-line bg-surface-solid shadow-panel" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-2 border-b border-line p-3">
          <div className="flex-1">
            <TextField ref={ref} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('inst.region.keyboard.search')} aria-label={t('inst.region.keyboard.search')} leading={<SearchIcon size={14} />} />
          </div>
          <button type="button" onClick={onClose} aria-label={t('frame.close')} className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-hover">
            <CloseIcon size={12} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {!all && (
            <p className="flex items-center gap-2 p-3 text-[13px] text-muted">
              <Spinner /> {t('settings.loading')}
            </p>
          )}
          {list.map((l) => (
            <button
              key={`${l.layout}:${l.variant}`}
              type="button"
              onClick={() => onPick({ layout: l.layout, variant: l.variant, label: l.description })}
              className="flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-[13px] hover:bg-hover"
            >
              <span className="flex-1 truncate">{l.description}</span>
              <span className="font-mono text-[11px] text-muted">
                {l.layout}
                {l.variant ? `+${l.variant}` : ''}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
