import { useTopic } from '@shared/app/hooks';
import { patternStyle, wallpaperLook } from '@shared/app/wallpaper';
import { t, type TranslationKey } from '@shared/i18n';
import { BUILTIN_WALLPAPERS, PATTERNS, type Settings } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { Card, Note, Row, SectionTitle, SliderRow } from '@shared/ui/Card';
import { CloseIcon, PlusIcon } from '@shared/ui/icons';
import { ChoiceCards, ComingLaterPill } from '@shared/ui/Pills';
import { Segmented } from '@shared/ui/Segmented';
import { Select } from '@shared/ui/Select';
import { Toggle } from '@shared/ui/Toggle';
import { ColorChoice, minutes, setSettings, useSettings } from '../../components';
import type { SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'wallpaper', label: 'settings.personal.wallpaper', kw: 'settings.kw.wallpaper' },
  { page: 'wallpaper', anchor: 'pictures', label: 'settings.personal.addPicture' },
  { page: 'wallpaper', anchor: 'matte', label: 'settings.wp.matte' },
  { page: 'wallpaper', anchor: 'fit', label: 'settings.wp.fit', kw: 'settings.kw.fit' },
  { page: 'wallpaper', anchor: 'pattern', label: 'settings.wp.pattern', desc: 'settings.wp.pattern.desc', kw: 'settings.kw.pattern' },
  { page: 'wallpaper', anchor: 'pattern-opacity', label: 'settings.wp.patternOpacity' },
  { page: 'wallpaper', anchor: 'slideshow', label: 'settings.wp.slideshow', desc: 'settings.wp.slideshow.desc', kw: 'settings.kw.slideshow' },
  { page: 'wallpaper', anchor: 'per-monitor', label: 'settings.wp.perMonitor' },
];

const FITS = ['fill', 'fit', 'stretch', 'center', 'tile'] as const;

/** A small sample of a pattern, drawn the way the desktop draws it. */
function PatternSample({ s, kind }: { s: Settings; kind: Settings['appearance']['pattern'] }) {
  const look = wallpaperLook(s.wallpaper.startsWith('builtin:') ? s.wallpaper : 'builtin:default', null, { matte: s.appearance.matte });
  const style = patternStyle({ ...s.appearance, pattern: kind, patternOpacity: Math.max(60, s.appearance.patternOpacity) });
  return (
    <span className={`relative block h-full w-full ${look.className}`} style={look.style}>
      {style && <span style={style} />}
    </span>
  );
}

function Thumb({
  selected,
  look,
  label,
  onClick,
  onRemove,
}: {
  selected: boolean;
  look: ReturnType<typeof wallpaperLook>;
  label: string;
  onClick: () => void;
  onRemove?: () => void;
}) {
  return (
    <div className="group relative flex min-w-0 flex-col gap-1">
      <button type="button" onClick={onClick} className="flex min-w-0 flex-col gap-1 text-left" data-tip={label} aria-pressed={selected}>
        <span
          className={`block aspect-[16/10] w-full rounded-[8px] border ${look.className} ${
            selected ? 'border-accent ring-2 ring-[var(--lithe-focus-ring)]' : 'border-line'
          }`}
          style={look.style}
        />
        <span className="truncate text-[12px] text-muted">{label}</span>
      </button>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={t('settings.wp.removeRecent')}
          data-tip={t('settings.wp.removeRecent')}
          className="absolute right-1 top-1 hidden h-5 w-5 items-center justify-center rounded-full bg-surface-solid text-muted shadow-knob hover:text-text group-hover:flex"
        >
          <CloseIcon size={11} />
        </button>
      )}
    </div>
  );
}

export function WallpaperPage() {
  const s = useSettings();
  const a = s.appearance;
  const thumbs = useTopic<Record<string, string | null>>(lithe?.recentWallpapers, {});
  const set = (appearance: Partial<Settings['appearance']>) => setSettings({ appearance });
  const pick = (wallpaper: string) => setSettings({ wallpaper, appearance: { slideshow: { ...a.slideshow, enabled: false } } });
  const isPicture = !s.wallpaper.startsWith('builtin:');

  return (
    <>
      <Card>
        <div className="lithe-row grid grid-cols-4 gap-3 p-4" data-anchor="pictures">
          {BUILTIN_WALLPAPERS.map((w) => (
            <Thumb
              key={w}
              selected={s.wallpaper === `builtin:${w}`}
              look={wallpaperLook(`builtin:${w}`, null, { matte: a.matte })}
              label={t(`wallpaper.${w}` as TranslationKey)}
              onClick={() => pick(`builtin:${w}`)}
            />
          ))}
          {s.recentWallpapers.map((p) => (
            <Thumb
              key={p}
              selected={s.wallpaper === p}
              look={thumbs[p] ? wallpaperLook(p, thumbs[p]!) : { className: 'bg-control' }}
              label={p.slice(p.lastIndexOf('/') + 1)}
              onClick={() => pick(p)}
              onRemove={() => setSettings({ recentWallpapers: s.recentWallpapers.filter((x) => x !== p), ...(s.wallpaper === p ? { wallpaper: 'builtin:default' } : {}) })}
            />
          ))}
          <button
            type="button"
            onClick={() => lithe?.desktop.chooseWallpaper()}
            className="flex aspect-[16/10] flex-col items-center justify-center gap-1 rounded-[8px] border border-dashed border-line-strong text-[12px] text-muted hover:bg-hover hover:text-text"
          >
            <PlusIcon size={18} />
            {t('settings.personal.addPicture')}
          </button>
        </div>
        {s.wallpaper === 'builtin:matte' && (
          <ColorChoice label={t('settings.wp.matte')} description={t('settings.wp.matte.desc')} value={a.matte} onChange={(matte) => set({ matte })} anchor="matte" />
        )}
        <Row label={t('settings.wp.fit')} description={isPicture ? t('settings.wp.fit.desc') : t('settings.wp.fit.onlyPictures')} anchor="fit" disabled={!isPicture}>
          <Select
            label={t('settings.wp.fit')}
            value={a.wallpaperFit}
            onChange={(wallpaperFit) => set({ wallpaperFit })}
            options={FITS.map((f) => ({ value: f, label: t(`settings.wp.fit.${f}` as TranslationKey) }))}
          />
        </Row>
        <Row label={t('settings.wp.perMonitor')} description={t('settings.wp.perMonitor.desc')} anchor="per-monitor" disabled badge={<ComingLaterPill />}>
          <Toggle label={t('settings.wp.perMonitor')} checked={false} onChange={() => undefined} disabled />
        </Row>
      </Card>

      <SectionTitle anchor="pattern">{t('settings.wp.pattern')}</SectionTitle>
      <Card>
        <ChoiceCards
          label={t('settings.wp.pattern')}
          columns={6}
          value={a.pattern}
          onChange={(pattern) => set({ pattern, ...(pattern !== 'none' && a.patternOpacity === 0 ? { patternOpacity: 40 } : {}) })}
          options={PATTERNS.map((p) => ({ value: p, label: t(`settings.wp.pattern.${p}` as TranslationKey), preview: <PatternSample s={s} kind={p} /> }))}
        />
        <SliderRow
          anchor="pattern-opacity"
          label={t('settings.wp.patternOpacity')}
          value={a.patternOpacity / 100}
          onChange={(v) => set({ patternOpacity: Math.round(v * 100) })}
          text={`${a.patternOpacity}%`}
          disabled={a.pattern === 'none'}
        />
        <Row label={t('settings.wp.patternDensity')} disabled={a.pattern === 'none' || a.pattern === 'grain'}>
          <Segmented
            label={t('settings.wp.patternDensity')}
            value={a.patternDensity}
            onChange={(patternDensity) => set({ patternDensity })}
            options={(['fine', 'normal', 'coarse'] as const).map((d) => ({ value: d, label: t(`settings.wp.density.${d}` as TranslationKey) }))}
          />
        </Row>
        <ColorChoice label={t('settings.wp.patternTint')} value={a.patternTint} onChange={(patternTint) => set({ patternTint })} />
      </Card>
      <Note>{t('settings.wp.pattern.desc')}</Note>

      <SectionTitle anchor="slideshow">{t('settings.wp.slideshow')}</SectionTitle>
      <Card>
        <Row label={t('settings.wp.slideshow')} description={t('settings.wp.slideshow.desc')}>
          <Toggle
            label={t('settings.wp.slideshow')}
            checked={a.slideshow.enabled}
            onChange={(enabled) => {
              if (enabled && !a.slideshow.folder) void lithe?.desktop.chooseSlideshowFolder();
              else set({ slideshow: { ...a.slideshow, enabled } });
            }}
          />
        </Row>
        <Row label={t('settings.wp.slideshow.folder')} description={a.slideshow.folder ?? t('settings.wp.slideshow.none')}>
          <Button onClick={() => void lithe?.desktop.chooseSlideshowFolder()}>{t('settings.wp.slideshow.choose')}</Button>
        </Row>
        <Row label={t('settings.wp.slideshow.interval')} disabled={!a.slideshow.enabled}>
          <Select
            label={t('settings.wp.slideshow.interval')}
            value={String(a.slideshow.interval)}
            onChange={(v) => set({ slideshow: { ...a.slideshow, interval: Number(v) as Settings['appearance']['slideshow']['interval'] } })}
            options={[5, 15, 60, 1440].map((m) => ({ value: String(m), label: m === 1440 ? t('settings.wp.slideshow.daily') : minutes(m) }))}
          />
        </Row>
        <Row label={t('settings.wp.slideshow.shuffle')} disabled={!a.slideshow.enabled}>
          <Toggle label={t('settings.wp.slideshow.shuffle')} checked={a.slideshow.shuffle} onChange={(shuffle) => set({ slideshow: { ...a.slideshow, shuffle } })} />
        </Row>
        <Row label={t('settings.wp.slideshow.next')} disabled={!a.slideshow.enabled}>
          <Button onClick={() => void lithe?.desktop.nextWallpaper()}>{t('settings.wp.slideshow.nextButton')}</Button>
        </Row>
      </Card>
    </>
  );
}
