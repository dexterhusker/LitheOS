import { useEffect, useMemo, useState } from 'react';
import { useSettings } from '@shared/app/mount';
import { useNow, useTopic } from '@shared/app/hooks';
import { getLanguage, LANGUAGES, t, type Language, type TranslationKey } from '@shared/i18n';
import type { KeyboardLayout, NtpState, XkbLayout } from '@shared/ipc';
import { fold } from '@shared/search';
import { Button } from '@shared/ui/Button';
import { Card, Row, SectionTitle } from '@shared/ui/Card';
import { ClockIcon, GlobeIcon, KeyboardIcon, SearchIcon } from '@shared/ui/icons';
import { Select } from '@shared/ui/Select';
import { Spinner } from '@shared/ui/Spinner';
import { TextField } from '@shared/ui/TextField';
import { Toggle } from '@shared/ui/Toggle';
import { ComingLaterPill } from '@shared/ui/Pills';
import { ErrorLine, FeatureGate, PageLink, useAdminAction, useFeatures } from '../../components';
import type { Navigate, SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'time', label: 'settings.time', kw: 'settings.kw.time' },
  { page: 'time', anchor: 'language', label: 'settings.time.language', kw: 'settings.kw.language' },
  { page: 'time', anchor: 'keyboard', label: 'settings.time.keyboard', kw: 'settings.kw.keyboardLayout' },
  { page: 'time', anchor: 'switch-keys', label: 'settings.tz.switchKeys' },
  { page: 'time', anchor: 'time-zone', label: 'settings.time.zone', kw: 'settings.kw.timezone' },
  { page: 'time', anchor: 'ntp', label: 'settings.tz.ntp', desc: 'settings.tz.ntp.desc', kw: 'settings.kw.ntp' },
];

/** Network time: the clock set from the internet. */
function NtpRow() {
  const ntp = useTopic<NtpState | null>(lithe?.ntp, null);
  const features = useFeatures();
  const action = useAdminAction();
  if (ntp === null) return null;
  // no time service on this system (ISOs before systemd-timesyncd was added): offer it
  if (!ntp.supported && features && !features.timesync) {
    return (
      <FeatureGate feature="timesync" title={t('settings.tz.ntp')} description={t('settings.tz.ntp.install')}>
        {null}
      </FeatureGate>
    );
  }
  return (
    <Card>
      <Row label={t('settings.tz.ntp')} description={t(ntp.supported ? 'settings.tz.ntp.desc' : 'settings.tz.ntp.unavailable')} anchor="ntp" disabled={!ntp.supported}>
        <Toggle label={t('settings.tz.ntp')} checked={ntp.enabled} disabled={action.busy || !ntp.supported} onChange={(on) => void action.run(() => lithe!.ntp.set(on))} />
      </Row>
      <ErrorLine>{action.error}</ErrorLine>
    </Card>
  );
}

/** Each language in its own name. */
const NATIVE: Record<Language, string> = { en: 'English', es: 'Español', ca: 'Català' };

type City = [name: string, ascii: string, country: string, zone: string, population: number, lat: number, lon: number];

export function TimeLanguagePage({ navigate }: { navigate: Navigate }) {
  const settings = useSettings();
  return (
    <>
      <Card>
        <Row icon={<GlobeIcon size={20} />} label={t('settings.time.language')} description={t('settings.time.language.desc')} anchor="language">
          <Select
            label={t('settings.time.language')}
            value={settings.language}
            options={LANGUAGES.map((l) => ({ value: l, label: NATIVE[l] }))}
            onChange={(language) => lithe?.settings.set({ language })}
          />
        </Row>
      </Card>
      <SectionTitle anchor="keyboard">{t('settings.time.keyboard')}</SectionTitle>
      <KeyboardSection />
      {(settings.keyboard?.layouts.length ?? 0) > 1 && (
        <>
          <div className="h-3" />
          <Card>
            <Row label={t('settings.tz.switchKeys')} description={t('settings.tz.switchKeys.desc')} anchor="switch-keys">
              <Select
                label={t('settings.tz.switchKeys')}
                value={settings.input.keyboard.switchKeys}
                onChange={(switchKeys) => lithe?.settings.set({ input: { keyboard: { switchKeys } } })}
                options={(['alt_shift', 'win_space', 'ctrl_shift', 'caps'] as const).map((k) => ({ value: k, label: t(`settings.tz.switch.${k}` as TranslationKey) }))}
              />
            </Row>
            <Row label={t('settings.tz.perWindow')} description={t('settings.tz.perWindow.desc')} disabled badge={<ComingLaterPill />} />
          </Card>
        </>
      )}
      <SectionTitle anchor="time-zone">{t('settings.time.zone')}</SectionTitle>
      <TimeZoneSection />
      <div className="h-3" />
      <NtpRow />
      <div className="h-3" />
      <Card>
        <PageLink icon={<ClockIcon size={20} />} label={t('settings.page.formats')} description={t('settings.hub.formats')} onClick={() => navigate('region-formats')} />
      </Card>
    </>
  );
}

// ------------------------------------------------------------------ keyboard

function KeyboardSection() {
  const settings = useSettings();
  const [all, setAll] = useState<XkbLayout[]>([]);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const layouts = settings.keyboard?.layouts ?? [];

  useEffect(() => {
    void lithe?.system.keyboardLayouts().then(setAll);
  }, []);

  const describe = (l: KeyboardLayout) =>
    all.find((x) => x.layout === l.layout && x.variant === l.variant)?.description ?? [l.layout, l.variant].filter(Boolean).join(' / ');
  const save = (next: KeyboardLayout[]) => lithe?.settings.set({ keyboard: next.length ? { layouts: next } : null });

  const matches = useMemo(() => {
    const q = fold(query);
    if (!q) return [];
    return all.filter((l) => fold(`${l.description} ${l.layout} ${l.variant}`).includes(q)).slice(0, 40);
  }, [all, query]);

  return (
    <Card>
      {layouts.length === 0 && <Row icon={<KeyboardIcon size={20} />} label={t('settings.time.keyboard.system')} />}
      {layouts.map((l, i) => (
        <Row
          key={`${l.layout}:${l.variant}`}
          icon={<KeyboardIcon size={20} />}
          label={describe(l)}
          description={i === 0 ? t('settings.time.keyboard.default') : undefined}
        >
          {i > 0 && <Button variant="plain" onClick={() => save([l, ...layouts.filter((_, j) => j !== i)])}>{t('settings.time.keyboard.makeDefault')}</Button>}
          <Button variant="plain" onClick={() => save(layouts.filter((_, j) => j !== i))}>
            {t('settings.time.keyboard.remove')}
          </Button>
        </Row>
      ))}
      {layouts.length > 1 && <Row label={t('settings.time.keyboard.switch')} />}
      {adding ? (
        <div className="px-4 py-3">
          <TextField
            autoFocus
            leading={<SearchIcon size={15} />}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('settings.time.keyboard.search')}
            aria-label={t('settings.time.keyboard.search')}
          />
          <div className="mt-2 max-h-[240px] overflow-y-auto">
            {matches.map((l) => (
              <button
                key={`${l.layout}:${l.variant}`}
                type="button"
                className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-left text-[13px] hover:bg-hover"
                onClick={() => {
                  const next = [...layouts.filter((x) => x.layout !== l.layout || x.variant !== l.variant), { layout: l.layout, variant: l.variant }];
                  save(next.slice(0, 4));
                  setAdding(false);
                  setQuery('');
                }}
              >
                <span>{l.description}</span>
                <span className="text-[11px] text-muted">{[l.layout, l.variant].filter(Boolean).join(' · ')}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <Row label={t('settings.time.keyboard.test')}>
          <TextField placeholder={t('settings.time.keyboard.testHint')} aria-label={t('settings.time.keyboard.test')} className="w-[220px]" />
          <Button onClick={() => setAdding(true)} disabled={layouts.length >= 4}>
            {t('settings.time.keyboard.add')}
          </Button>
        </Row>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ time zone

function TimeZoneSection() {
  const zone = useTopic<string>(lithe?.system.timeZone, '');
  const now = useNow();
  const lang = getLanguage();
  const [cities, setCities] = useState<City[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const regions = useMemo(() => new Intl.DisplayNames([lang], { type: 'region' }), [lang]);

  // the city list (GeoNames, ~1.6 MB) loads only when it is needed
  useEffect(() => {
    if (!searching || cities) return;
    void import('@shared/data/cities.json').then((m) => setCities(m.default as unknown as City[]));
  }, [searching, cities]);

  const results = useMemo(() => {
    const q = fold(query);
    if (!cities || q.length < 2) return [];
    const out: City[] = [];
    for (const c of cities) {
      if (fold(c[0]).startsWith(q) || (c[1] && fold(c[1]).startsWith(q))) out.push(c);
      if (out.length >= 30) break;
    }
    return out;
  }, [cities, query]);

  const timeIn = (z: string) => {
    try {
      return now.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit', timeZone: z });
    } catch {
      return '';
    }
  };
  const offset = (z: string) => {
    try {
      return new Intl.DateTimeFormat('en', { timeZone: z, timeZoneName: 'shortOffset' })
        .formatToParts(now)
        .find((p) => p.type === 'timeZoneName')?.value;
    } catch {
      return '';
    }
  };

  const choose = async (c: City) => {
    if (!lithe) return;
    setStatus(null);
    const res = await lithe.system.setTimeZone(c[3]);
    if (res.ok) {
      setSearching(false);
      setQuery('');
    } else if (res.error !== 'cancelled') setStatus(res.error === 'denied' ? t('settings.admin.denied') : t('settings.time.zoneFailed'));
  };

  return (
    <Card>
      <Row icon={<ClockIcon size={20} />} label={zone.replace(/_/g, ' ')} description={`${timeIn(zone)} · ${offset(zone) ?? ''}`}>
        {!searching && <Button onClick={() => setSearching(true)}>{t('settings.time.zoneChange')}</Button>}
      </Row>
      {status && <Row label={<span className="text-danger">{status}</span>} />}
      {searching && (
        <div className="px-4 py-3">
          <TextField
            autoFocus
            leading={<SearchIcon size={15} />}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('settings.time.citySearch')}
            aria-label={t('settings.time.citySearch')}
          />
          {!cities && (
            <div className="mt-3 flex items-center gap-2 text-[12px] text-muted">
              <Spinner /> {t('settings.loading')}
            </div>
          )}
          <div className="mt-2 max-h-[260px] overflow-y-auto">
            {results.map((c, i) => (
              <button
                key={`${c[0]}-${c[2]}-${i}`}
                type="button"
                className="flex w-full items-center justify-between gap-3 rounded-[6px] px-2 py-1.5 text-left text-[13px] hover:bg-hover"
                onClick={() => void choose(c)}
              >
                <span className="min-w-0 truncate">
                  {c[0]}, <span className="text-muted">{regions.of(c[2]) ?? c[2]}</span>
                </span>
                <span className="shrink-0 text-[12px] tabular-nums text-muted">
                  {timeIn(c[3])} · {offset(c[3])}
                </span>
              </button>
            ))}
          </div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-[11px] text-muted">{t('settings.time.geonames')}</span>
            <Button variant="plain" onClick={() => setSearching(false)}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
