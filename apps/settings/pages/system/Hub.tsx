import { useTopic } from '@shared/app/hooks';
import { t } from '@shared/i18n';
import type { AudioState, DisplayState, GraphicsInfo, PowerDetails, PowerState, StorageState } from '@shared/ipc';
import { Card } from '@shared/ui/Card';
import { ChipIcon, DriveIcon, LayersIcon, MonitorIcon, PowerIcon, SpeakerIcon } from '@shared/ui/icons';
import { bytes, PageLink, useSettings } from '../../components';
import type { Navigate, SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [{ page: 'system', label: 'settings.system', kw: 'settings.kw.system' }];

/** System: a summary row for each part, leading to its page. */
export function SystemHub({ navigate }: { navigate: Navigate }) {
  const s = useSettings();
  const monitors = useTopic<DisplayState | null>(lithe?.monitors, null);
  const audio = useTopic<AudioState | null>(lithe?.audio, null);
  const graphics = useTopic<GraphicsInfo | null>(lithe?.graphics, null);
  const power = useTopic<PowerState | null>(lithe?.power, null);
  const details = useTopic<PowerDetails | null>(lithe?.power.details, null);
  const storage = useTopic<StorageState | null>(lithe?.storage, null);
  const main = monitors?.outputs.find((o) => o.primary && o.enabled) ?? monitors?.outputs.find((o) => o.enabled);
  const screens = monitors?.outputs.filter((o) => o.enabled).length ?? 0;
  const output = audio?.outputs.find((o) => o.active);

  return (
    <Card>
      <PageLink
        icon={<MonitorIcon size={20} />}
        label={t('settings.display')}
        description={[
          screens > 1 ? t('settings.hub.screens', { count: screens }) : main?.mode?.replace('x', ' × '),
          main?.rate ? `${Math.round(main.rate)} Hz` : '',
          `${Math.round(s.display.scale * 100)}%`,
          monitors?.nightLightActive ? t('settings.dsp.night') : '',
        ]
          .filter(Boolean)
          .join(' · ')}
        onClick={() => navigate('display')}
      />
      <PageLink
        icon={<SpeakerIcon size={20} />}
        label={t('settings.sound')}
        description={output ? `${output.name} · ${Math.round((audio?.volume ?? 0) * 100)}%` : audio?.available ? '' : t('controlcentre.sound.unavailable')}
        onClick={() => navigate('sound')}
      />
      <PageLink icon={<ChipIcon size={20} />} label={t('settings.graphics')} description={graphics?.gpus.map((g) => g.name).join(' · ') || undefined} onClick={() => navigate('graphics')} />
      <PageLink
        icon={<PowerIcon size={20} />}
        label={t('settings.power')}
        description={[power?.battery ? `${power.battery.percent}%` : '', details?.profile ? t(`settings.pwr.mode.${details.profile}` as never) : t('settings.power.summary')].filter(Boolean).join(' · ')}
        onClick={() => navigate('power')}
      />
      <PageLink
        icon={<DriveIcon size={20} />}
        label={t('settings.storage')}
        description={storage?.total ? t('settings.hub.storage', { free: bytes(storage.free) }) : undefined}
        onClick={() => navigate('storage')}
      />
      <PageLink icon={<LayersIcon size={20} />} label={t('settings.multitasking')} description={t('settings.hub.multitasking')} onClick={() => navigate('multitasking')} />
    </Card>
  );
}
