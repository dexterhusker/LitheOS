import type { ReactNode } from 'react';
import { t, type TranslationKey } from '../../i18n';
import { compatOf, irisTierInfo, irisVoiceModelInfo, isVoiceModel, type IrisDownloadId, type IrisHardware, type IrisResult, type IrisState, type IrisTierId } from '../../iris';
import { bytes } from '../bytes';
import { Button } from '../Button';
import { Row } from '../Card';
import { Badge, Meter } from '../Pills';
import { Spinner } from '../Spinner';

const lithe = window.lithe;
const k = (s: string) => s as TranslationKey;

/** Whether this computer can run a tier, and what it costs. */
export function CompatBadge({ tier, hardware }: { tier: IrisTierId; hardware: IrisHardware }) {
  const compat = compatOf(tier, hardware);
  const size = irisTierInfo(tier).size;
  const text = compat === 'heavy' ? t(hardware.vram >= size ? 'settings.iris.compat.heavy.vram' : 'settings.iris.compat.heavy.ram', { size: bytes(size) }) : t(k(`settings.iris.compat.${compat}`));
  return <Badge tone={compat === 'exceeds' ? 'danger' : compat === 'heavy' ? 'warning' : 'neutral'}>{text}</Badge>;
}

export const downloadRunning = (s: IrisState): boolean => !!s.download && s.download.phase !== 'paused' && s.download.phase !== 'failed';

/** Whether a download may start now. */
export const canDownload = (s: IrisState): boolean => s.llm.allowed && s.policy.network;

/** The progress of the running (paused, failed) download. */
export function DownloadProgress({ state, id, label }: { state: IrisState; id: IrisDownloadId; label: string }) {
  const d = state.download?.tier === id ? state.download : null;
  if (!d) return null;
  const running = d.phase !== 'paused' && d.phase !== 'failed';
  return (
    <div className="flex flex-col gap-1.5 px-4 pb-3">
      <div className="flex items-center gap-2 text-[12px] text-muted">
        {running && <Spinner size={12} />}
        <span className="flex-1">{t(k(`settings.iris.phase.${d.phase}`))}</span>
        <span className="tabular-nums">
          {bytes(d.received)} / {bytes(d.total)}
        </span>
      </div>
      <Meter parts={[{ value: d.received, color: d.phase === 'failed' ? 'var(--lithe-danger)' : 'var(--lithe-accent)' }]} total={d.total} height={4} label={label} />
      {d.error && <p className="text-[12px] text-danger">{t(k(`settings.iris.error.${d.error}`))}</p>}
    </div>
  );
}

/**
 * A model that can be downloaded (a language model or a speech model): download, pause,
 * resume, use and delete.
 */
export function DownloadRow({
  id,
  state,
  installed,
  description,
  selected,
  onUse,
  act,
}: {
  id: IrisDownloadId;
  state: IrisState;
  installed: boolean;
  description: ReactNode;
  selected: boolean;
  /** Absent: nothing to choose. */
  onUse?: () => void;
  act: (fn: () => Promise<IrisResult>) => void;
}) {
  const info = isVoiceModel(id) ? irisVoiceModelInfo(id) : irisTierInfo(id);
  const d = state.download?.tier === id ? state.download : null;
  const running = !!d && downloadRunning(state);
  const canFetch = canDownload(state);
  const remove = async () => {
    const yes = await lithe.shell.dialog({
      kind: 'confirm',
      title: t('settings.iris.delete.title', { name: info.name }),
      message: t('settings.iris.delete.message', { size: bytes(info.size) }),
      confirmLabel: t('settings.iris.delete'),
      danger: true,
    });
    if (yes) act(() => lithe.iris.deleteTier(id));
  };
  return (
    <div>
      <Row label={info.name} description={description}>
        {installed ? (
          <>
            {!selected && onUse && (
              <Button disabled={!state.policy.enabled || state.llm.light} onClick={onUse}>
                {t('settings.iris.use')}
              </Button>
            )}
            <Button onClick={() => void remove()}>{t('settings.iris.delete')}</Button>
          </>
        ) : d ? (
          <>
            {running ? (
              <Button onClick={() => act(() => lithe.iris.downloadTier(id, 'pause'))}>{t('settings.iris.pause')}</Button>
            ) : (
              <Button disabled={!canFetch} onClick={() => act(() => lithe.iris.downloadTier(id, 'start'))}>
                {t('settings.iris.resume')}
              </Button>
            )}
            <Button onClick={() => act(() => lithe.iris.downloadTier(id, 'cancel'))}>{t('common.cancel')}</Button>
          </>
        ) : (
          <Button disabled={!canFetch || downloadRunning(state)} onClick={() => act(() => lithe.iris.downloadTier(id, 'start'))}>
            {t('settings.iris.download')}
          </Button>
        )}
      </Row>
      <DownloadProgress state={state} id={id} label={info.name} />
    </div>
  );
}
