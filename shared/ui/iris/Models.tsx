import { t, type TranslationKey } from '../../i18n';
import { irisTierInfo, type IrisModel, type IrisResult, type IrisState } from '../../iris';
import { bytes } from '../bytes';
import { Button } from '../Button';
import { Row } from '../Card';
import { Badge } from '../Pills';
import { CompatBadge, DownloadRow } from './DownloadRow';

const lithe = window.lithe;
const k = (s: string) => s as TranslationKey;

function TierRow({ m, s, act }: { m: IrisModel; s: IrisState; act: (fn: () => Promise<IrisResult>) => void }) {
  const info = irisTierInfo(m.id);
  const selected = s.selected === m.id;
  return (
    <DownloadRow
      id={m.id}
      state={s}
      installed={m.installed}
      selected={selected}
      onUse={() => act(() => lithe.iris.switchModel(m.id))}
      act={act}
      description={
        <>
          {t(k(`settings.iris.tier.${m.id}`))}
          <span className="mt-1 flex flex-wrap items-center gap-1.5">
            {m.recommended && <Badge tone="accent">{t('settings.iris.recommended')}</Badge>}
            <CompatBadge tier={m.id} hardware={s.hardware} />
            {selected && <Badge tone="success">{t('settings.iris.inUse')}</Badge>}
            {m.residency !== 'unloaded' && <Badge>{t(m.residency === 'loaded' ? 'settings.iris.inMemory' : 'settings.iris.loading')}</Badge>}
            <span className="text-[11px]">
              {info.base} · {info.licence} · {bytes(info.size)}
            </span>
          </span>
        </>
      }
    />
  );
}

/** The rows of Iris Pulse and the four tiers (inside a Card). */
export function ModelRows({ s, act }: { s: IrisState; act: (fn: () => Promise<IrisResult>) => void }) {
  return (
    <>
      <Row
        label={t('settings.iris.pulse')}
        description={
          <span className="flex flex-wrap items-center gap-1.5">
            <Badge>{t('settings.iris.compat.zero')}</Badge>
            {!s.selected && <Badge tone="success">{t('settings.iris.inUse')}</Badge>}
          </span>
        }
      >
        {s.selected && (
          <Button disabled={!s.policy.enabled} onClick={() => act(() => lithe.iris.switchModel(''))}>
            {t('settings.iris.use')}
          </Button>
        )}
      </Row>
      {s.models.map((m) => (
        <TierRow key={m.id} m={m} s={s} act={act} />
      ))}
    </>
  );
}

export function hardwareText(s: IrisState): string {
  const gb = (n: number) => `${Math.round(n / 1024 ** 3)} GB`;
  return s.hardware.vram
    ? t('settings.iris.hardware', { ram: gb(s.hardware.ram), vram: gb(s.hardware.vram) })
    : t('settings.iris.hardware.noVram', { ram: gb(s.hardware.ram) });
}
