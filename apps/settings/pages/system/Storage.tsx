import { useEffect } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t, type TranslationKey } from '@shared/i18n';
import type { Places, StorageState } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { Card, Note, Row, SectionTitle } from '@shared/ui/Card';
import { DriveIcon, EjectIcon } from '@shared/ui/icons';
import { Badge, Meter } from '@shared/ui/Pills';
import { Segmented } from '@shared/ui/Segmented';
import { Spinner } from '@shared/ui/Spinner';
import { Toggle } from '@shared/ui/Toggle';
import { bytes, ErrorLine, FeatureGate, setSettings, useAdminAction, useSettings } from '../../components';
import type { SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'storage', label: 'settings.storage', kw: 'settings.kw.storage' },
  { page: 'storage', anchor: 'usage', label: 'settings.sto.usage', kw: 'settings.kw.diskUsage' },
  { page: 'storage', anchor: 'clean', label: 'settings.sto.clean', kw: 'settings.kw.clean' },
  { page: 'storage', anchor: 'drives', label: 'settings.sto.drives', kw: 'settings.kw.drives' },
  { page: 'storage', anchor: 'automount', label: 'settings.sto.automount' },
  { page: 'storage', anchor: 'memory', label: 'settings.sto.memory', kw: 'settings.kw.zram' },
];

const EMPTY: StorageState = { total: 0, free: 0, breakdown: null, analysing: false, disks: [], zram: null, swappiness: 60 };
const PARTS = [
  { key: 'system', color: 'var(--lithe-part-system)' },
  { key: 'apps', color: 'var(--lithe-part-windows)' },
  { key: 'personal', color: 'var(--lithe-part-linux)' },
  { key: 'cache', color: 'var(--lithe-part-data)' },
  { key: 'trash', color: 'var(--lithe-part-swap)' },
] as const;

const HEALTH_TONE = { good: 'success', warning: 'warning', failing: 'danger', unknown: 'neutral' } as const;

export function StoragePage() {
  const s = useSettings();
  const st = useTopic<StorageState>(lithe?.storage, EMPTY);
  const places = useTopic<Places | null>(lithe?.files.places, null);
  const clean = useAdminAction();
  const memory = useAdminAction();
  useEffect(() => {
    void lithe?.storage.analyse();
    void lithe?.storage.refresh();
  }, []);
  const b = st.breakdown;
  const used = st.total - st.free;
  const swapPreset = st.swappiness >= 120 ? 'aggressive' : 'standard';

  return (
    <>
      <Card>
        <div className="lithe-row flex flex-col gap-2 px-4 py-4" data-anchor="usage">
          <div className="flex items-baseline justify-between">
            <span className="text-[13px] font-medium">{t('settings.sto.system')}</span>
            <span className="text-[12px] text-muted">{t('settings.sto.used', { used: bytes(used), total: bytes(st.total) })}</span>
          </div>
          <Meter
            label={t('settings.sto.usage')}
            height={12}
            total={st.total || 1}
            parts={
              b
                ? PARTS.map((p) => ({ value: b[p.key], color: p.color, label: `${t(`settings.sto.part.${p.key}` as TranslationKey)} · ${bytes(b[p.key])}` }))
                : [{ value: used, color: 'var(--lithe-part-system)' }]
            }
          />
          {b ? (
            <div className="grid grid-cols-3 gap-x-4 gap-y-1 pt-1">
              {PARTS.map((p) => (
                <span key={p.key} className="flex items-center gap-1.5 text-[12px]">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: p.color }} />
                  <span className="truncate">{t(`settings.sto.part.${p.key}` as TranslationKey)}</span>
                  <span className="ml-auto tabular-nums text-muted">{bytes(b[p.key])}</span>
                </span>
              ))}
              <span className="flex items-center gap-1.5 text-[12px]">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-control" />
                {t('settings.sto.free')}
                <span className="ml-auto tabular-nums text-muted">{bytes(st.free)}</span>
              </span>
            </div>
          ) : (
            <span className="flex items-center gap-2 text-[12px] text-muted">
              {st.analysing && <Spinner size={12} />}
              {t('settings.sto.analysing')}
            </span>
          )}
        </div>
        <Row label={t('settings.sto.clean')} description={t('settings.sto.clean.desc')} anchor="clean">
          <Button disabled={!b?.trash} onClick={() => void lithe?.files.emptyTrash().then(() => lithe?.storage.analyse(true))}>
            {t('settings.sto.emptyTrash')}
          </Button>
          <Button disabled={clean.busy} onClick={() => void clean.run(() => lithe!.storage.clean())}>
            {clean.busy && <Spinner size={12} />}
            {t('settings.sto.cleanCaches')}
          </Button>
        </Row>
        <ErrorLine>{clean.error}</ErrorLine>
      </Card>

      <SectionTitle anchor="drives">{t('settings.sto.drives')}</SectionTitle>
      <Card>
        {st.disks
          .filter((d) => !d.removable)
          .map((d) => (
            <Row key={d.id} icon={<DriveIcon size={20} />} label={d.model} description={[bytes(d.size), d.bus.toUpperCase(), d.temperature !== null ? `${d.temperature} °C` : ''].filter(Boolean).join(' · ')}>
              {d.health !== 'unknown' && <Badge tone={HEALTH_TONE[d.health]}>{t(`settings.sto.health.${d.health}` as TranslationKey)}</Badge>}
            </Row>
          ))}
        {(places?.drives ?? []).map((p) => (
          <Row key={p.id} icon={<DriveIcon size={20} />} label={p.label} description={[bytes(p.size), p.mountPoint ?? t('settings.sto.notMounted')].join(' · ')}>
            {p.mountPoint ? (
              <Button onClick={() => void lithe?.files.unmount(p.id)}>
                <EjectIcon size={14} />
                {t('settings.sto.eject')}
              </Button>
            ) : (
              <Button onClick={() => void lithe?.files.mount(p.id)}>{t('settings.sto.mount')}</Button>
            )}
          </Row>
        ))}
        {st.disks.length === 0 && !places?.drives.length && <Row label={t('settings.sto.noDrives')} />}
        <Row label={t('settings.sto.automount')} description={t('settings.sto.automount.desc')} anchor="automount">
          <Toggle label={t('settings.sto.automount')} checked={s.storage.automount} onChange={(automount) => setSettings({ storage: { automount } })} />
        </Row>
      </Card>

      <SectionTitle anchor="memory">{t('settings.sto.memory')}</SectionTitle>
      <FeatureGate feature="zram" title={t('settings.sto.zram')} description={t('settings.sto.zram.install')}>
        <Card>
          <Row
            label={t('settings.sto.zram')}
            description={
              st.zram
                ? t('settings.sto.zram.state', {
                    size: bytes(st.zram.size),
                    used: bytes(st.zram.used),
                    ratio: st.zram.compressed ? (st.zram.used / st.zram.compressed).toFixed(1) : '—',
                    algo: st.zram.algorithm,
                  })
                : t('settings.sto.zram.off')
            }
          >
            <Segmented
              label={t('settings.sto.zram.size')}
              value=""
              onChange={(v) => void memory.run(() => lithe!.storage.setZram(Number(v)))}
              options={['25', '50', '75'].map((v) => ({ value: v, label: `${v}%`, title: t('settings.sto.zram.size') }))}
            />
          </Row>
          <Row label={t('settings.sto.swappiness')} description={t(`settings.sto.swappiness.${swapPreset}.desc` as TranslationKey)}>
            <Segmented
              label={t('settings.sto.swappiness')}
              value={swapPreset}
              onChange={(v) => void memory.run(() => lithe!.storage.setSwappiness(v === 'aggressive' ? 150 : 60))}
              options={[
                { value: 'standard', label: t('settings.sto.swappiness.standard') },
                { value: 'aggressive', label: t('settings.sto.swappiness.aggressive') },
              ]}
            />
          </Row>
          <ErrorLine>{memory.error}</ErrorLine>
        </Card>
      </FeatureGate>
      <Note>{t('settings.sto.memory.note')}</Note>
    </>
  );
}
