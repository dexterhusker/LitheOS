import { useEffect, useState } from 'react';
import { t, type TranslationKey } from '@shared/i18n';
import { CORNERS, WINDOW_CONTROLS, type LookChoices, type Settings, type WindowControls } from '@shared/ipc';
import { settingsDefaults } from '@shared/settingsSchema';
import { AccentPicker } from '@shared/ui/AccentPicker';
import { Card, Disclosure, Note, Row, SectionTitle, SliderRow } from '@shared/ui/Card';
import { MoonIcon, SunIcon, CloseIcon, MinimizeIcon, EnterFullScreenIcon } from '@shared/ui/icons';
import { ChoiceCards } from '@shared/ui/Pills';
import { Segmented } from '@shared/ui/Segmented';
import { Select } from '@shared/ui/Select';
import { TextField } from '@shared/ui/TextField';
import { Toggle } from '@shared/ui/Toggle';
import { ResetRow, setSettings, useSettings } from '../../components';
import type { SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'theme', label: 'settings.page.theme', kw: 'settings.kw.theme' },
  { page: 'theme', anchor: 'theme-mode', label: 'settings.theme.mode', desc: 'settings.theme.mode.desc', kw: 'settings.kw.themeMode' },
  { page: 'theme', anchor: 'accent', label: 'settings.personal.accent', kw: 'settings.kw.accent' },
  { page: 'theme', anchor: 'match-accent', label: 'settings.theme.matchAccent', desc: 'settings.theme.matchAccent.desc' },
  { page: 'theme', anchor: 'glass', label: 'settings.theme.glass', desc: 'settings.theme.glass.desc', kw: 'settings.kw.glass' },
  { page: 'theme', anchor: 'corners', label: 'settings.theme.corners', kw: 'settings.kw.corners' },
  { page: 'theme', anchor: 'window-controls', label: 'settings.theme.controls', kw: 'settings.kw.controls' },
  { page: 'theme', anchor: 'controls-side', label: 'settings.theme.controlsSide' },
  { page: 'theme', anchor: 'font', label: 'settings.theme.font', kw: 'settings.kw.font' },
  { page: 'theme', anchor: 'mono-font', label: 'settings.theme.monoFont' },
  { page: 'theme', anchor: 'text-size', label: 'settings.theme.textSize', kw: 'settings.kw.textSize' },
  { page: 'theme', anchor: 'hinting', label: 'settings.theme.hinting', kw: 'settings.kw.hinting' },
  { page: 'theme', anchor: 'cursor-theme', label: 'settings.theme.cursor', kw: 'settings.kw.cursor' },
  { page: 'theme', anchor: 'cursor-size', label: 'settings.theme.cursorSize' },
  { page: 'theme', anchor: 'icon-theme', label: 'settings.theme.icons', kw: 'settings.kw.icons' },
];

/** Light / Dark / Auto, the same control on the hub and here. */
export function ThemeMode() {
  const s = useSettings();
  return (
    <Segmented
      label={t('settings.theme.mode')}
      value={s.themeMode === 'auto' ? 'auto' : s.theme}
      onChange={(v) => setSettings(v === 'auto' ? { themeMode: 'auto' } : { themeMode: 'manual', theme: v })}
      options={[
        { value: 'light', label: <><SunIcon size={14} /> {t('common.theme.light')}</> },
        { value: 'dark', label: <><MoonIcon size={14} /> {t('common.theme.dark')}</> },
        { value: 'auto', label: t('settings.theme.auto') },
      ]}
    />
  );
}

/** A small picture of each window-button style. */
function ControlsPreview({ style }: { style: WindowControls }) {
  if (style === 'dots') {
    return (
      <span className="flex gap-1.5">
        <span className="h-3 w-3 rounded-full border border-[var(--lithe-dot-border)] bg-[var(--lithe-dot-close)]" />
        <span className="h-3 w-3 rounded-full border border-[var(--lithe-dot-border)] bg-[var(--lithe-dot-min)]" />
        <span className="h-3 w-3 rounded-full border border-[var(--lithe-dot-border)] bg-[var(--lithe-dot-full)]" />
      </span>
    );
  }
  if (style === 'pills') {
    return (
      <span className="flex gap-1">
        <span className="h-3 w-6 rounded-full bg-control" />
        <span className="h-3 w-6 rounded-full bg-control" />
        <span className="h-3 w-6 rounded-full bg-danger" />
      </span>
    );
  }
  const size = style === 'hairline' ? 11 : 14;
  return (
    <span className={`flex items-center ${style === 'hairline' ? 'gap-2 text-muted' : 'gap-1.5 text-text'}`}>
      <MinimizeIcon size={size} />
      <EnterFullScreenIcon size={size} />
      <CloseIcon size={size} />
    </span>
  );
}

const GLASS_PRESETS = [
  { value: '0', label: 'settings.theme.glass.solid' },
  { value: '30', label: 'settings.theme.glass.subtle' },
  { value: '60', label: 'settings.theme.glass.frosted' },
] as const;

/** Fonts people pick most, first in the list. */
const POPULAR = ['Inter', 'Noto Sans', 'DejaVu Sans', 'Liberation Sans', 'Cantarell', 'Ubuntu', 'Roboto', 'Open Sans'];

function FontRow({
  label,
  anchor,
  value,
  fonts,
  onChange,
}: {
  label: string;
  anchor: string;
  value: string;
  fonts: string[];
  onChange: (v: string) => void;
}) {
  // the list shows the popular ones and the current one first (a menu holds 60 at most);
  // any other installed font can be typed below
  const ordered = [...new Set([...POPULAR.filter((f) => fonts.includes(f)), ...(value ? [value] : []), ...fonts])].slice(0, 58);
  const [typed, setTyped] = useState('');
  return (
    <>
      <Row label={label} anchor={anchor}>
        <Select
          label={label}
          value={value}
          onChange={onChange}
          options={[{ value: '', label: t('settings.theme.font.default') }, ...ordered.map((f) => ({ value: f, label: f }))]}
        />
      </Row>
      {fonts.length > ordered.length && (
        <Row label={t('settings.theme.font.other')} description={t('settings.theme.font.other.desc')}>
          <TextField
            value={typed}
            placeholder={t('settings.theme.font.other.placeholder')}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && fonts.includes(typed.trim())) onChange(typed.trim());
            }}
            invalid={!!typed.trim() && !fonts.some((f) => f.toLowerCase().startsWith(typed.trim().toLowerCase()))}
            list={`${anchor}-fonts`}
            aria-label={t('settings.theme.font.other')}
          />
          <datalist id={`${anchor}-fonts`}>
            {fonts
              .filter((f) => typed && f.toLowerCase().includes(typed.toLowerCase()))
              .slice(0, 40)
              .map((f) => (
                <option key={f} value={f} />
              ))}
          </datalist>
        </Row>
      )}
    </>
  );
}

export function ThemePage() {
  const s = useSettings();
  const a = s.appearance;
  const [choices, setChoices] = useState<LookChoices | null>(null);
  useEffect(() => void lithe?.look.choices().then(setChoices), []);
  const set = (appearance: Partial<Settings['appearance']>) => setSettings({ appearance });
  const solid = s.accessibility.reduceTransparency || s.accessibility.highContrast;
  const preset = GLASS_PRESETS.find((p) => Number(p.value) === a.glass)?.value;

  return (
    <>
      <Card>
        <Row label={t('settings.theme.mode')} description={t('settings.theme.mode.desc')} anchor="theme-mode">
          <ThemeMode />
        </Row>
        <Row label={t('settings.personal.accent')} description={t('settings.personal.accent.desc')} anchor="accent">
          <AccentPicker value={s.accent} onChange={(accent) => setSettings({ accent, appearance: { matchAccent: false } })} />
        </Row>
        <Row label={t('settings.theme.matchAccent')} description={t('settings.theme.matchAccent.desc')} anchor="match-accent">
          <Toggle label={t('settings.theme.matchAccent')} checked={a.matchAccent} onChange={(matchAccent) => set({ matchAccent })} />
        </Row>
      </Card>

      <SectionTitle>{t('settings.theme.surfaces')}</SectionTitle>
      <Card>
        <SliderRow
          anchor="glass"
          label={t('settings.theme.glass')}
          description={!lithe?.compositing ? t('settings.theme.glass.noCompositor') : solid ? t('settings.theme.glass.forcedSolid') : t('settings.theme.glass.desc')}
          value={a.glass / 100}
          onChange={(v) => set({ glass: Math.round(v * 100) })}
          text={a.glass === 0 ? t('settings.theme.glass.solid') : `${a.glass}%`}
          disabled={solid}
        />
        <Row label={t('settings.theme.glass.presets')}>
          <Segmented
            label={t('settings.theme.glass.presets')}
            value={preset ?? ''}
            onChange={(v) => set({ glass: Number(v) })}
            options={GLASS_PRESETS.map((p) => ({ value: p.value, label: t(p.label) }))}
          />
        </Row>
        <Row label={t('settings.theme.corners')} description={t('settings.theme.corners.desc')} anchor="corners">
          <Segmented
            label={t('settings.theme.corners')}
            value={a.corners}
            onChange={(corners) => set({ corners })}
            options={CORNERS.map((c) => ({ value: c, label: t(`inst.look.corners.${c}` as TranslationKey) }))}
          />
        </Row>
      </Card>

      <SectionTitle anchor="window-controls">{t('settings.theme.controls')}</SectionTitle>
      <Card>
        <ChoiceCards
          label={t('settings.theme.controls')}
          value={a.controls}
          onChange={(controls) => set({ controls })}
          options={WINDOW_CONTROLS.map((c) => ({
            value: c,
            label: t(`settings.theme.controls.${c}` as TranslationKey),
            preview: <ControlsPreview style={c} />,
          }))}
        />
        <Row label={t('settings.theme.controlsSide')} description={t('settings.theme.controlsSide.desc')} anchor="controls-side">
          <Segmented
            label={t('settings.theme.controlsSide')}
            value={a.controlsLeft ? 'left' : 'right'}
            onChange={(v) => set({ controlsLeft: v === 'left' })}
            options={[
              { value: 'left', label: t('settings.personal.dock.left') },
              { value: 'right', label: t('settings.personal.dock.right') },
            ]}
          />
        </Row>
      </Card>

      <SectionTitle>{t('settings.theme.fonts')}</SectionTitle>
      <Card>
        {choices ? (
          <>
            <FontRow label={t('settings.theme.font')} anchor="font" value={a.font} fonts={choices.fonts} onChange={(font) => set({ font })} />
            <FontRow label={t('settings.theme.monoFont')} anchor="mono-font" value={a.monoFont} fonts={choices.monoFonts} onChange={(monoFont) => set({ monoFont })} />
          </>
        ) : (
          <Row label={t('settings.theme.font')} description={t('settings.loading')} />
        )}
        <Row label={t('settings.theme.textSize')} description={t('settings.theme.textSize.desc')} anchor="text-size">
          <Segmented
            label={t('settings.theme.textSize')}
            value={String(a.fontScale)}
            onChange={(v) => set({ fontScale: Number(v) as Settings['appearance']['fontScale'] })}
            options={[
              { value: '0.9', label: t('settings.theme.textSize.small') },
              { value: '1', label: t('settings.theme.textSize.default') },
              { value: '1.15', label: t('settings.theme.textSize.large') },
              { value: '1.3', label: t('settings.theme.textSize.larger') },
            ]}
          />
        </Row>
        <Disclosure description={t('settings.theme.fonts.advanced')}>
          <Row label={t('settings.theme.hinting')} description={t('settings.theme.hinting.desc')} anchor="hinting">
            <Select
              label={t('settings.theme.hinting')}
              value={a.hinting}
              onChange={(hinting) => set({ hinting })}
              options={(['none', 'slight', 'medium', 'full'] as const).map((h) => ({ value: h, label: t(`settings.theme.hinting.${h}` as TranslationKey) }))}
            />
          </Row>
          <Row label={t('settings.theme.antialias')} description={t('settings.theme.antialias.desc')}>
            <Select
              label={t('settings.theme.antialias')}
              value={a.antialias}
              onChange={(antialias) => set({ antialias })}
              options={(['grayscale', 'subpixel', 'none'] as const).map((h) => ({ value: h, label: t(`settings.theme.antialias.${h}` as TranslationKey) }))}
            />
          </Row>
        </Disclosure>
      </Card>
      <Note>{t('settings.theme.fonts.note')}</Note>

      <SectionTitle>{t('settings.theme.pointerIcons')}</SectionTitle>
      <Card>
        <Row label={t('settings.theme.cursor')} anchor="cursor-theme">
          <Select
            label={t('settings.theme.cursor')}
            value={a.cursorTheme}
            onChange={(cursorTheme) => set({ cursorTheme })}
            options={[{ value: '', label: t('settings.theme.default') }, ...(choices?.cursorThemes ?? []).map((c) => ({ value: c, label: c }))]}
          />
        </Row>
        <Row label={t('settings.theme.cursorSize')} anchor="cursor-size">
          <Segmented
            label={t('settings.theme.cursorSize')}
            value={String(a.cursorSize)}
            onChange={(v) => set({ cursorSize: Number(v) as Settings['appearance']['cursorSize'] })}
            options={[24, 32, 48, 64].map((n) => ({ value: String(n), label: `${n}` }))}
          />
        </Row>
        <Row label={t('settings.theme.icons')} description={t('settings.theme.icons.desc')} anchor="icon-theme">
          <Select
            label={t('settings.theme.icons')}
            value={a.iconTheme}
            onChange={(iconTheme) => set({ iconTheme })}
            options={[{ value: '', label: t('settings.theme.default') }, ...(choices?.iconThemes ?? []).filter((x) => x !== 'Adwaita').map((c) => ({ value: c, label: c }))]}
          />
        </Row>
      </Card>
      <Note>{t('settings.theme.cursor.note')}</Note>

      <SectionTitle>{t('settings.reset')}</SectionTitle>
      <Card>
        <ResetRow
          onReset={() => {
            const d = settingsDefaults().appearance;
            // the wallpaper's part has its own page: keep it
            set({ ...d, pattern: a.pattern, patternOpacity: a.patternOpacity, patternDensity: a.patternDensity, patternTint: a.patternTint, matte: a.matte, wallpaperFit: a.wallpaperFit, slideshow: a.slideshow });
          }}
        />
      </Card>
    </>
  );
}
