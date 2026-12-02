import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { t, type TranslationKey } from '@shared/i18n';
import { BUILTIN_WALLPAPERS } from '@shared/ipc';
import { AccentPicker } from '@shared/ui/AccentPicker';
import { Button } from '@shared/ui/Button';
import { CheckIcon, CloseIcon, MoonIcon, ShieldIcon, SunIcon } from '@shared/ui/icons';
import { Slider } from '@shared/ui/Slider';
import { TextField } from '@shared/ui/TextField';
import { Toggle } from '@shared/ui/Toggle';
import { RADII, glassAlpha } from '@shared/theme/radii';
import { LEVEL_BADGES } from '@shared/security';
import { useInstall } from '../InstallerApp';
import { edition, LEVEL_KEYS, usernameFrom } from '../state';
import { Later, LevelPill, Panel, PanelTitle, Pills, StageTitle } from '../ui';

const lithe = window.lithe;
const k = (s: string) => s as TranslationKey;

/** 05 — Identity & workspace: the account, the look, the shell. */
export function IdentityStage() {
  const { tab } = useInstall();
  if (tab === 0) return <Account />;
  if (tab === 1) return <Aesthetics />;
  return <Shell />;
}

// ------------------------------------------------------------------ glyph avatars

const GLYPHS: ((c: string) => ReactNode)[] = [
  (c) => <circle cx="32" cy="32" r="14" fill={c} />,
  (c) => <path d="M32 16l16 28H16z" fill={c} />,
  (c) => <rect x="19" y="19" width="26" height="26" rx="5" fill={c} />,
  (c) => <path d="M32 14l15.6 9v18L32 50l-15.6-9V23z" fill={c} />,
  (c) => <path d="M32 14l18 18-18 18-18-18z" fill={c} />,
  (c) => <circle cx="32" cy="32" r="13" fill="none" stroke={c} strokeWidth="7" />,
  (c) => <path d="M14 28c6-6 12 6 18 0s12 6 18 0M14 38c6-6 12 6 18 0s12 6 18 0" fill="none" stroke={c} strokeWidth="5" strokeLinecap="round" />,
  (c) => <path d="M32 13l5 12.5 13.5.8-10.4 8.7 3.4 13.1L32 40.8l-11.5 7.3 3.4-13.1-10.4-8.7 13.5-.8z" fill={c} />,
];

/** A geometric glyph on the accent colour (the account picture before a photo is chosen). */
export function Glyph({ index, size }: { index: number; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden className="shrink-0 rounded-full">
      <rect width="64" height="64" fill="var(--lithe-accent)" />
      <rect width="64" height="64" fill="url(#glyph-shade)" />
      <defs>
        <linearGradient id="glyph-shade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--lithe-on-accent)" stopOpacity="0.18" />
          <stop offset="1" stopColor="var(--lithe-on-accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {GLYPHS[index % GLYPHS.length]!('var(--lithe-on-accent)')}
    </svg>
  );
}

// ------------------------------------------------------------------ 05.1 account & security

function strength(pw: string): number {
  let n = 0;
  if (pw.length >= 8) n += 1;
  if (pw.length >= 12) n += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) n += 1;
  if (/\d/.test(pw) && /[^a-zA-Z0-9]/.test(pw)) n += 1;
  return Math.min(4, n);
}

function Account() {
  const { s, set } = useInstall();
  const [levels, setLevels] = useState(false);
  const e = edition(s.edition);
  const level = s.securityLevel ?? e.level;
  const str = strength(s.password);
  return (
    <>
      <StageTitle title={t('inst.account.title')} subtitle={t('inst.account.subtitle')} />
      <div className="grid grid-cols-[1.25fr_1fr] gap-3">
        <Panel>
          <div className="mb-4 flex items-center gap-4">
            <Glyph index={s.glyph} size={72} />
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('inst.account.picture')}>
              {GLYPHS.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  role="radio"
                  aria-checked={s.glyph === i}
                  aria-label={`${t('inst.account.picture')} ${i + 1}`}
                  onClick={() => set({ glyph: i })}
                  className={`rounded-full ${s.glyph === i ? 'ring-2 ring-[var(--lithe-focus-ring)] ring-offset-2 ring-offset-[var(--lithe-surface-solid)]' : 'opacity-70 hover:opacity-100'}`}
                >
                  <Glyph index={i} size={30} />
                </button>
              ))}
            </div>
          </div>
          <Field label={t('inst.account.name')}>
            <TextField
              value={s.name}
              onChange={(ev) => {
                const name = ev.target.value;
                const user = s.usernameEdited ? s.username : usernameFrom(name);
                set({ name, username: user, hostname: s.hostnameEdited ? s.hostname : user ? `${user}-pc` : 'lithe-pc' });
              }}
              aria-label={t('inst.account.name')}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('inst.account.username')} hint={`/home/${s.username || '…'}`}>
              <TextField value={s.username} onChange={(ev) => set({ username: ev.target.value.toLowerCase(), usernameEdited: true })} aria-label={t('inst.account.username')} />
            </Field>
            <Field label={t('inst.account.hostname')} hint={t('inst.account.hostname.hint')}>
              <TextField value={s.hostname} onChange={(ev) => set({ hostname: ev.target.value.toLowerCase(), hostnameEdited: true })} aria-label={t('inst.account.hostname')} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('inst.account.password')} hint={t('inst.account.password.hint')}>
              <TextField reveal value={s.password} onChange={(ev) => set({ password: ev.target.value })} aria-label={t('inst.account.password')} />
            </Field>
            <Field label={t('inst.account.password2')}>
              <TextField
                reveal
                value={s.password2}
                invalid={!!s.password2 && s.password2 !== s.password}
                onChange={(ev) => set({ password2: ev.target.value })}
                aria-label={t('inst.account.password2')}
              />
            </Field>
          </div>
          {s.password && (
            <div className="flex items-center gap-2 text-[12px] text-muted">
              <span className="flex h-1.5 w-32 overflow-hidden rounded-full bg-control">
                <span className={`h-full ${str >= 3 ? 'bg-success' : str === 2 ? 'bg-warning' : 'bg-danger'}`} style={{ width: `${(Math.max(1, str) / 4) * 100}%` }} />
              </span>
              {t(k(`inst.account.strength.${Math.max(1, str)}`))}
            </div>
          )}
        </Panel>

        <div className="flex flex-col gap-3">
          <Panel>
            <PanelTitle extra={s.lockMode !== 'password' ? <Later /> : undefined}>{t('inst.account.lockMode')}</PanelTitle>
            <Pills
              value={s.lockMode}
              onChange={(v) => set({ lockMode: v })}
              options={[
                { value: 'password', label: t('inst.account.lock.password') },
                { value: 'pin', label: t('inst.account.lock.pin') },
                { value: 'instant', label: t('inst.account.lock.instant') },
              ]}
            />
            {s.lockMode === 'pin' && (
              <div className="mt-2">
                <TextField
                  value={s.pin}
                  inputMode="numeric"
                  maxLength={8}
                  onChange={(ev) => set({ pin: ev.target.value.replace(/\D/g, '') })}
                  placeholder={t('inst.account.pin')}
                  aria-label={t('inst.account.pin')}
                />
              </div>
            )}
            <p className="mt-2 text-[12px] leading-snug text-muted">{t(k(`inst.account.lock.${s.lockMode}.desc`))}</p>
          </Panel>
          <Panel>
            <PanelTitle icon={<ShieldIcon size={16} />}>
              {t('inst.account.security')}
            </PanelTitle>
            <div className="flex items-center gap-2">
              <LevelPill level={level} label={t(LEVEL_KEYS[level]!)} />
              <span className="flex-1 text-[12px] text-muted">{s.securityLevel === null ? t('inst.account.security.default') : ''}</span>
              <Button onClick={() => setLevels(true)}>{t('inst.account.security.customize')}</Button>
            </div>
            <p className="mt-2 text-[12px] leading-snug text-muted">{t(k(`inst.level.${level}.desc`))}</p>
            <div className="mt-3 flex items-center gap-2 border-t border-line pt-3">
              <span className="flex-1">
                <span className="block text-[13px]">{t('inst.account.timeshift')}</span>
                <span className="block text-[12px] text-muted">{t('inst.account.timeshift.desc')}</span>
              </span>
              <Toggle label={t('inst.account.timeshift')} checked={s.timeshift} onChange={(v) => set({ timeshift: v })} />
            </div>
            {s.timeshift && (
              <div className="mt-2 flex flex-col gap-1.5">
                <span className="text-[12px] text-muted">{t('inst.account.timeshift.every')}</span>
                <Pills
                  value={s.timeshiftEvery}
                  onChange={(v) => set({ timeshiftEvery: v })}
                  options={[
                    { value: 'boot', label: t('inst.account.timeshift.boot') },
                    { value: 'hourly', label: t('inst.account.timeshift.hourly') },
                    { value: 'daily', label: t('inst.account.timeshift.daily') },
                    { value: 'weekly', label: t('inst.account.timeshift.weekly') },
                    { value: 'monthly', label: t('inst.account.timeshift.monthly') },
                  ]}
                />
                <span className="text-[12px] text-muted">{t('inst.account.timeshift.keep', { count: s.timeshiftKeep })}</span>
                <div className="w-[220px]">
                  <Slider label={t('inst.account.timeshift.keep', { count: s.timeshiftKeep })} value={(s.timeshiftKeep - 1) / 19} onChange={(v) => set({ timeshiftKeep: Math.round(1 + v * 19) })} />
                </div>
              </div>
            )}
          </Panel>
        </div>
      </div>
      {levels && <Levels current={level} onClose={() => setLevels(false)} onPick={(l) => { set({ securityLevel: l }); setLevels(false); }} />}
    </>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="mb-3 flex flex-col gap-1">
      <span className="text-[12px] text-muted">{label}</span>
      {children}
      {hint && <span className="text-[11px] text-muted">{hint}</span>}
    </label>
  );
}

/** What each level changes (Security Levels Specification), and what it breaks. */
const AREAS = ['privileges', 'firewall', 'kernel', 'iris'] as const;

function Levels({ current, onClose, onPick }: { current: number; onClose: () => void; onPick: (l: number) => void }) {
  const [shown, setShown] = useState(current);
  const [waiver, setWaiver] = useState(false);
  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-scrim" onClick={onClose}>
      <div className="flex max-h-[90%] w-[820px] flex-col rounded-[14px] border border-line bg-surface-solid shadow-panel" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">
          <ShieldIcon size={16} className="text-accent" />
          <h2 className="flex-1 text-[15px] font-semibold">{t('inst.account.security')}</h2>
          <button type="button" onClick={onClose} aria-label={t('frame.close')} className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-hover">
            <CloseIcon size={12} />
          </button>
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="flex w-[250px] shrink-0 flex-col gap-1 border-r border-line p-2">
            {LEVEL_KEYS.map((key, l) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setShown(l);
                  setWaiver(false);
                }}
                className={`flex flex-col items-start gap-1 rounded-[10px] px-3 py-2 text-left ${shown === l ? 'bg-selection' : 'hover:bg-hover'}`}
              >
                <span className="flex w-full items-center gap-2">
                  <LevelPill level={l} label={t(key)} />
                  {current === l && <CheckIcon size={13} className="ml-auto text-accent" />}
                </span>
                <span className="text-[11px] text-muted">{t(k(`inst.level.${l}.for`))}</span>
              </button>
            ))}
          </div>
          <div className="min-w-0 flex-1 overflow-y-auto p-4">
            <h3 className="text-[16px] font-semibold">{t(LEVEL_KEYS[shown]!)}</h3>
            <p className="mt-1 text-[13px] leading-snug text-muted">{t(k(`inst.level.${shown}.desc`))}</p>
            {LEVEL_BADGES[shown] && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {LEVEL_BADGES[shown]!.map((b) => (
                  <span key={b} className="rounded-full bg-[var(--lithe-warning-soft)] px-2 py-0.5 text-[11px] font-semibold text-warning">
                    {t(k(b))}
                  </span>
                ))}
              </div>
            )}
            <dl className="mt-4 flex flex-col gap-3">
              {AREAS.map((a) => (
                <div key={a}>
                  <dt className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
                    {t(k(`inst.level.area.${a}`))}
                  </dt>
                  <dd className="mt-0.5 text-[13px] leading-snug text-text">{t(k(`inst.level.${shown}.${a}`))}</dd>
                </div>
              ))}
            </dl>
            {shown === 0 && (
              <label className="mt-4 flex items-start gap-2 rounded-[10px] border border-danger p-3 text-[12px] leading-snug">
                <input type="checkbox" checked={waiver} onChange={(e) => setWaiver(e.target.checked)} className="mt-0.5 accent-[var(--lithe-danger)]" />
                {t('inst.level.0.waiver')}
              </label>
            )}
            <div className="mt-4 flex justify-end">
              <Button variant={shown === 0 ? 'danger' : 'primary'} disabled={shown === 0 && !waiver} onClick={() => onPick(shown)}>
                {t('inst.level.use', { level: shown })}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ 05.2 aesthetics


/** The 24 values the look is made of (read from the live theme, plus the choices here). */
const TOKENS = [
  'bg', 'surface-solid', 'surface', 'popup-solid', 'text', 'text-muted', 'accent', 'on-accent',
  'selection', 'border', 'border-strong', 'hover', 'pressed', 'control', 'field', 'focus-ring',
  'danger', 'success', 'warning', 'scrim',
] as const;

function Aesthetics() {
  const { s, set } = useInstall();
  const [values, setValues] = useState<Record<string, string>>({});
  // the colour tokens change with polarity and accent: read them again after each change
  useEffect(() => {
    const id = window.setTimeout(() => {
      const css = getComputedStyle(document.documentElement);
      setValues(Object.fromEntries(TOKENS.map((n) => [n, css.getPropertyValue(`--lithe-${n}`).trim()])));
    }, 50);
    return () => window.clearTimeout(id);
  }, [s.polarity, s.accent]);

  const radii = RADII[s.corners];
  const r = [radii.sm, radii.md, radii.window] as const;
  const preview: CSSProperties = { ['--pv-alpha' as string]: String(glassAlpha(s.glass)) };
  const tokens: [string, string][] = [
    ...TOKENS.map((n) => [n, values[n] ?? ''] as [string, string]),
    ['radius-window', `${r[2]}px`],
    ['radius-control', `${r[0]}px`],
    ['glass', `${s.glass}%`],
    ['pattern', `${s.pattern}%`],
  ];

  return (
    <>
      <StageTitle title={t('inst.look.title')} subtitle={t('inst.look.subtitle')} />
      <div className="grid grid-cols-[300px_1fr] gap-3">
        <Panel className="flex flex-col gap-4">
          <Control label={t('inst.look.polarity')}>
            <Pills
              value={s.polarity}
              onChange={(v) => {
                set({ polarity: v });
                lithe?.settings.set({ theme: v });
              }}
              options={[
                { value: 'light', label: <span className="flex items-center gap-1"><SunIcon size={13} /> {t('common.theme.light')}</span> },
                { value: 'dark', label: <span className="flex items-center gap-1"><MoonIcon size={13} /> {t('common.theme.dark')}</span> },
              ]}
            />
          </Control>
          <Control label={t('inst.look.accent')}>
            <AccentPicker
              value={s.accent}
              onChange={(a) => {
                set({ accent: a });
                lithe?.settings.set({ accent: a });
              }}
            />
          </Control>
          <Control label={t('inst.look.texture')}>
            <div className="grid grid-cols-4 gap-1.5">
              {BUILTIN_WALLPAPERS.map((w) => (
                <button
                  key={w}
                  type="button"
                  aria-label={t(k(`wallpaper.${w}`))}
                  data-tip={t(k(`wallpaper.${w}`))}
                  onClick={() => {
                    set({ texture: w });
                    lithe?.settings.set({ wallpaper: `builtin:${w}` });
                  }}
                  className={`h-9 rounded-[6px] border ${w === 'default' ? 'lithe-wallpaper' : `lithe-wallpaper-${w}`} ${s.texture === w ? 'border-accent ring-1 ring-accent' : 'border-line'}`}
                />
              ))}
            </div>
          </Control>
          <Control label={`${t('inst.look.pattern')} · ${s.pattern}%`}>
            <Slider
              label={t('inst.look.pattern')}
              value={s.pattern / 100}
              onChange={(v) => {
                const pattern = Math.round(v * 100);
                set({ pattern });
                lithe?.settings.set({ appearance: { pattern: pattern > 0 ? 'dots' : 'none', patternOpacity: pattern } });
              }}
            />
          </Control>
          <Control label={`${t('inst.look.glass')} · ${s.glass === 0 ? t('inst.look.solid') : `${s.glass}%`}`}>
            <Slider
              label={t('inst.look.glass')}
              value={s.glass / 100}
              onChange={(v) => {
                const glass = Math.round(v * 100);
                set({ glass });
                lithe?.settings.set({ appearance: { glass } });
              }}
            />
          </Control>
          <Control label={t('inst.look.corners')}>
            <Pills
              value={s.corners}
              onChange={(v) => {
                set({ corners: v });
                lithe?.settings.set({ appearance: { corners: v } });
              }}
              options={[
                { value: 'sharp', label: t('inst.look.corners.sharp') },
                { value: 'soft', label: t('inst.look.corners.soft') },
                { value: 'round', label: t('inst.look.corners.round') },
              ]}
            />
          </Control>
        </Panel>

        <div className="flex flex-col gap-3">
          {/* a small desktop drawn with the chosen tokens */}
          <div className={`relative h-[300px] overflow-hidden rounded-[14px] border border-line ${s.texture === 'default' ? 'lithe-wallpaper' : `lithe-wallpaper-${s.texture}`}`} style={preview}>
            <div
              className="absolute inset-0"
              style={{ backgroundImage: 'radial-gradient(var(--lithe-on-tile) 1px, transparent 1px)', backgroundSize: '14px 14px', opacity: s.pattern / 250 }}
            />
            <div className="absolute inset-x-0 top-0 flex h-6 items-center gap-3 px-3 text-[10px] font-semibold text-text" style={{ background: 'color-mix(in srgb, var(--lithe-surface-solid) calc(var(--pv-alpha) * 100%), transparent)' }}>
              <span className="h-2.5 w-2.5 rounded-[3px] bg-accent" />
              {t('app.files')}
              <span className="ml-auto font-normal">9:41</span>
            </div>
            <div
              className="absolute left-[12%] top-[16%] h-[58%] w-[56%] border border-line shadow-panel"
              style={{ borderRadius: r[2], background: 'color-mix(in srgb, var(--lithe-surface-solid) calc(var(--pv-alpha) * 100%), transparent)', backdropFilter: 'blur(14px)' }}
            >
              <div className="flex h-7 items-center gap-1.5 border-b border-line px-2.5">
                <span className="h-2 flex-1 rounded-full bg-control" />
                {s.chrome === 'pills' ? (
                  <span className="flex gap-1">
                    <span className="h-2.5 w-5 rounded-full bg-control" />
                    <span className="h-2.5 w-5 rounded-full bg-control" />
                    <span className="h-2.5 w-5 rounded-full bg-danger" />
                  </span>
                ) : (
                  <span className="text-[10px] text-muted">— ⤢ ✕</span>
                )}
              </div>
              <div className="flex flex-col gap-2 p-3">
                <span className="h-2 w-2/3 rounded-full bg-control" />
                <span className="h-2 w-1/2 rounded-full bg-control" />
                <span className="mt-2 inline-flex h-6 w-20 items-center justify-center text-[10px] font-semibold text-on-accent" style={{ borderRadius: r[0], background: 'var(--lithe-accent)' }}>
                  OK
                </span>
              </div>
            </div>
            <div
              className="absolute bottom-2 left-1/2 flex -translate-x-1/2 gap-1.5 border border-line p-1.5"
              style={{ borderRadius: r[1] + 4, background: 'color-mix(in srgb, var(--lithe-surface-solid) calc(var(--pv-alpha) * 100%), transparent)' }}
            >
              {[0, 1, 2, 3, 4].map((i) => (
                <span key={i} className={`h-7 w-7 ${i === 1 ? 'bg-accent' : 'bg-control'}`} style={{ borderRadius: r[1] }} />
              ))}
            </div>
          </div>
          <Panel className="p-3">
            <PanelTitle>{t('inst.look.tokens', { count: tokens.length })}</PanelTitle>
            <div className="grid grid-cols-4 gap-1.5">
              {tokens.map(([name, value]) => (
                <span key={name} className="flex items-center gap-1.5 rounded-[6px] bg-control px-1.5 py-1 text-[10.5px]" data-tip={value}>
                  {value.startsWith('#') || value.startsWith('rgb') ? (
                    <span className="h-3 w-3 shrink-0 rounded-[3px] border border-line" style={{ background: value }} />
                  ) : (
                    <span className="w-3 shrink-0 text-center text-muted">·</span>
                  )}
                  <span className="truncate font-mono text-muted">{name}</span>
                </span>
              ))}
            </div>
          </Panel>
          {s.edition === 'light' && s.glass > 0 && <p className="text-[12px] text-muted">{t('inst.look.lightHint')}</p>}
        </div>
      </div>
    </>
  );
}

function Control({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-1.5 text-[12px] font-medium text-muted">{label}</p>
      {children}
    </div>
  );
}

// ------------------------------------------------------------------ 05.3 workspace & shell

function Shell() {
  const { s, set } = useInstall();
  const dock = (patch: { position?: 'bottom' | 'left' | 'right'; iconSize?: number; autoHide?: boolean }) => lithe?.settings.set({ dock: patch });
  return (
    <>
      <StageTitle title={t('inst.shell.title')} subtitle={t('inst.shell.subtitle')} />
      <Panel className="flex flex-col divide-y divide-line p-0">
        <Line label={t('inst.shell.dockAlign')} live>
          <Pills
            value={s.dockAlign}
            onChange={(v) => {
              set({ dockAlign: v });
              dock({ position: v });
            }}
            options={[
              { value: 'bottom', label: t('settings.personal.dock.bottom') },
              { value: 'left', label: t('settings.personal.dock.left') },
              { value: 'right', label: t('settings.personal.dock.right') },
            ]}
          />
        </Line>
        <Line label={`${t('inst.shell.dockScale')} · ${s.dockScale} px`} live>
          <div className="w-[220px]">
            <Slider
              label={t('inst.shell.dockScale')}
              value={(s.dockScale - 32) / 40}
              onChange={(v) => {
                const size = Math.round(32 + v * 40);
                set({ dockScale: size });
                dock({ iconSize: size });
              }}
            />
          </div>
        </Line>
        <Line label={t('inst.shell.dockBehavior')} live>
          <Pills
            value={s.dockBehavior}
            onChange={(v) => {
              set({ dockBehavior: v });
              dock({ autoHide: v === 'autohide' });
            }}
            options={[
              { value: 'always', label: t('inst.shell.dock.always') },
              { value: 'autohide', label: t('inst.shell.dock.autohide') },
            ]}
          />
        </Line>
        <Line label={t('inst.shell.chrome')} live>
          <Pills
            value={s.chrome}
            onChange={(v) => {
              set({ chrome: v });
              lithe?.settings.set({ appearance: { controls: v } });
            }}
            options={[{ value: 'pills', label: 'Lithe Pills' }, { value: 'minimal', label: t('inst.shell.chrome.minimal') }]}
          />
        </Line>
        <Line label={t('inst.shell.close')} live>
          <Pills
            value={s.closeBehavior}
            onChange={(v) => {
              set({ closeBehavior: v });
              lithe?.settings.set({ windows: { closeLast: v } });
            }}
            options={[
              { value: 'quit', label: t('inst.shell.close.quit') },
              { value: 'background', label: t('inst.shell.close.background') },
            ]}
          />
        </Line>
        <Line label={t('inst.shell.placement')} live>
          <Pills
            value={s.placement}
            onChange={(v) => {
              set({ placement: v });
              lithe?.settings.set({ windows: { placement: v } });
            }}
            options={[
              { value: 'center', label: t('inst.shell.placement.center') },
              { value: 'cascade', label: t('inst.shell.placement.cascade') },
              { value: 'smart', label: t('inst.shell.placement.smart') },
            ]}
          />
        </Line>
        <Line label={t('inst.shell.desktopIcons')} live>
          <Pills
            value={s.desktopIcons}
            onChange={(v) => {
              set({ desktopIcons: v });
              lithe?.settings.set({ desktop: { arrange: v } });
            }}
            options={[
              { value: 'grid', label: t('inst.shell.desktopIcons.grid') },
              { value: 'free', label: t('inst.shell.desktopIcons.free') },
            ]}
          />
        </Line>
        <Line label={t('inst.shell.launcher')} live>
          <Pills
            value={s.launcher}
            onChange={(v) => {
              set({ launcher: v });
              lithe?.settings.set({ launcher: { layout: v } });
            }}
            options={[{ value: 'grid', label: t('inst.shell.launcher.grid') }, { value: 'list', label: t('inst.shell.launcher.list') }]} />
        </Line>
      </Panel>
      <p className="mt-3 text-center text-[12px] text-muted">{t('inst.shell.note')}</p>
    </>
  );
}

function Line({ label, live, children }: { label: string; live?: boolean; children: ReactNode }) {
  return (
    <div className="flex min-h-[56px] items-center gap-3 px-4 py-2">
      <span className="flex-1 text-[13px]">{label}</span>
      {live ? <span className="text-[11px] font-semibold uppercase tracking-wide text-accent">{t('inst.shell.live')}</span> : <Later />}
      {children}
    </div>
  );
}
