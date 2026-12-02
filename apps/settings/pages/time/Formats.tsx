import { useNow } from '@shared/app/hooks';
import { formatDate } from '@shared/app/formats';
import { t } from '@shared/i18n';
import type { Settings } from '@shared/ipc';
import { Card, Note, Row } from '@shared/ui/Card';
import { Segmented } from '@shared/ui/Segmented';
import { Toggle } from '@shared/ui/Toggle';
import { setSettings, useSettings } from '../../components';
import type { SearchEntry } from '../../registry';

export const SEARCH: SearchEntry[] = [
  { page: 'region-formats', label: 'settings.page.formats', kw: 'settings.kw.formats' },
  { page: 'region-formats', anchor: 'clock24', label: 'settings.tl.clock24' },
  { page: 'region-formats', anchor: 'date-format', label: 'settings.fmt.date', kw: 'settings.kw.dateFormat' },
  { page: 'region-formats', anchor: 'week-start', label: 'settings.fmt.week' },
  { page: 'region-formats', anchor: 'units', label: 'settings.fmt.units', kw: 'settings.kw.units' },
];

export function FormatsPage() {
  const s = useSettings();
  const f = s.time;
  const now = useNow();
  const set = (time: Partial<Settings['time']>) => setSettings({ time });
  return (
    <>
      <Card>
        <Row label={t('settings.tl.clock24')} description={now.toLocaleTimeString(s.language, { hour: '2-digit', minute: '2-digit', hour12: !f.clock24 })} anchor="clock24">
          <Toggle label={t('settings.tl.clock24')} checked={f.clock24} onChange={(clock24) => set({ clock24 })} />
        </Row>
        <Row label={t('settings.fmt.date')} description={formatDate(now, f.dateFormat)} anchor="date-format">
          <Segmented
            label={t('settings.fmt.date')}
            value={f.dateFormat}
            onChange={(dateFormat) => set({ dateFormat })}
            options={[
              { value: 'dmy', label: 'DD/MM/YYYY' },
              { value: 'mdy', label: 'MM/DD/YYYY' },
              { value: 'ymd', label: 'YYYY-MM-DD' },
            ]}
          />
        </Row>
        <Row label={t('settings.fmt.week')} anchor="week-start">
          <Segmented
            label={t('settings.fmt.week')}
            value={f.weekStart}
            onChange={(weekStart) => set({ weekStart })}
            options={[
              { value: 'monday', label: t('settings.fmt.monday') },
              { value: 'sunday', label: t('settings.fmt.sunday') },
            ]}
          />
        </Row>
        <Row label={t('settings.fmt.temperature')}>
          <Segmented
            label={t('settings.fmt.temperature')}
            value={f.temperature}
            onChange={(temperature) => set({ temperature })}
            options={[
              { value: 'c', label: '°C' },
              { value: 'f', label: '°F' },
            ]}
          />
        </Row>
        <Row label={t('settings.fmt.units')} anchor="units">
          <Segmented
            label={t('settings.fmt.units')}
            value={f.units}
            onChange={(units) => set({ units })}
            options={[
              { value: 'metric', label: t('settings.fmt.metric') },
              { value: 'imperial', label: t('settings.fmt.imperial') },
            ]}
          />
        </Row>
      </Card>
      <Note>{t('settings.fmt.note')}</Note>
    </>
  );
}
