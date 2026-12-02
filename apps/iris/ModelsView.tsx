import { useEffect, useState, type ReactNode } from 'react';
import { useTopic } from '@shared/app/hooks';
import { useSettings } from '@shared/app/mount';
import { t, type TranslationKey } from '@shared/i18n';
import { irisVoiceModelInfo, type IrisResult, type IrisState } from '@shared/iris';
import type { GpuLive, MonitorSample } from '@shared/ipc';
import { bytes } from '@shared/ui/bytes';
import { Card, Note, Row, SectionTitle } from '@shared/ui/Card';
import { DownloadRow } from '@shared/ui/iris/DownloadRow';
import { hardwareText, ModelRows } from '@shared/ui/iris/Models';
import { Badge, Meter } from '@shared/ui/Pills';
import { Select } from '@shared/ui/Select';
import { Toggle } from '@shared/ui/Toggle';

const lithe = window.lithe;
const k = (s: string) => s as TranslationKey;
const CONTEXTS = ['default', 'long16', 'long32', 'cpu'] as const;

function Tile({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-[10px] border border-line bg-surface-solid px-3 py-2.5">
      <span className="truncate text-[11px] uppercase tracking-wide text-muted">{label}</span>
      <span className="truncate text-[15px] font-semibold tabular-nums" data-tip={value}>
        {value}
      </span>
      {children}
    </div>
  );
}

/** Live memory, the active model's format, Pulse's registry and the last answer's speed. */
function Telemetry({ s, tokensPerSecond }: { s: IrisState; tokensPerSecond: number | null }) {
  const sample = useTopic<MonitorSample | null>(lithe?.monitor, null);
  const gpus = useTopic<GpuLive[]>(lithe?.graphics.live, []);
  // both are measured only while a page asks for them
  useEffect(() => {
    lithe.monitor.hold(true);
    lithe.graphics.hold(true);
    return () => {
      lithe.monitor.hold(false);
      lithe.graphics.hold(false);
    };
  }, []);
  const gpu = gpus.find((g) => g.vramTotal && g.vramUsed !== null);
  const bar = (used: number, total: number, label: string) => <Meter parts={[{ value: used, color: 'var(--lithe-accent)' }]} total={total} height={4} label={label} />;
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(210px,1fr))] gap-2.5" data-anchor="telemetry">
      <Tile label={t('iris.telemetry.vram')} value={gpu ? `${bytes(gpu.vramUsed!)} / ${bytes(gpu.vramTotal!)}` : s.hardware.vram ? bytes(s.hardware.vram) : t('iris.telemetry.noGpu')}>
        {gpu && bar(gpu.vramUsed!, gpu.vramTotal!, t('iris.telemetry.vram'))}
      </Tile>
      <Tile label={t('iris.telemetry.ram')} value={sample ? t('iris.telemetry.free', { free: bytes(sample.memTotal - sample.memUsed), total: bytes(sample.memTotal) }) : '—'}>
        {sample && bar(sample.memUsed, sample.memTotal, t('iris.telemetry.ram'))}
      </Tile>
      <Tile label={t('iris.telemetry.quant')} value={s.selected ? 'GGUF · Q4_K_M' : '—'} />
      <Tile label={t('iris.telemetry.pulse')} value={t('iris.telemetry.pulseCount', { count: s.pulse.apps + s.pulse.panels })} />
      <Tile label={t('iris.telemetry.speed')} value={tokensPerSecond ? t('iris.telemetry.tokens', { count: tokensPerSecond }) : '—'} />
    </div>
  );
}

/** The models on this computer, their disk space, how they run, and the speech models. */
export function ModelsView({ state: s, tokensPerSecond }: { state: IrisState; tokensPerSecond: number | null }) {
  const settings = useSettings().iris;
  const [error, setError] = useState<string | null>(null);
  const act = (fn: () => Promise<IrisResult>) => {
    setError(null);
    void fn().then((r) => !r.ok && setError(r.message ?? t(k(`settings.iris.error.${r.error}`))));
  };
  const light = s.llm.light;
  const total = s.storage.used + s.storage.free;
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[780px] px-5 py-4">
        <Telemetry s={s} tokensPerSecond={tokensPerSecond} />
        <Note>{hardwareText(s)}</Note>

        <SectionTitle>{t('settings.iris.models')}</SectionTitle>
        {light ? (
          <Note>{t('settings.iris.llm.light')}</Note>
        ) : (
          <>
            <Card>
              <ModelRows s={s} act={act} />
            </Card>
            {!s.policy.network && s.policy.enabled && <Note>{t('settings.iris.level.offline')}</Note>}
          </>
        )}
        {error && (
          <p role="alert" className="mt-2 px-1 text-[12px] text-danger [user-select:text]">
            {error}
          </p>
        )}

        <SectionTitle>{t('iris.storage')}</SectionTitle>
        <Card>
          <div className="lithe-row flex flex-col gap-1.5 px-4 py-3">
            <div className="flex items-baseline gap-3 text-[13px]">
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] [user-select:text]">{s.storage.dir}</span>
              <span className="shrink-0 text-[12px] text-muted">{t('settings.iris.storage', { used: bytes(s.storage.used), free: bytes(s.storage.free) })}</span>
            </div>
            <Meter parts={[{ value: s.storage.used, color: 'var(--lithe-accent)' }]} total={total} label={t('iris.storage')} />
            <span className="text-[12px] text-muted">{t('iris.storage.note')}</span>
          </div>
        </Card>

        {!light && (
          <>
            <SectionTitle>{t('iris.tuning')}</SectionTitle>
            <Card>
              <Row label={t('settings.iris.context')} description={t('settings.iris.context.desc')}>
                <Select
                  label={t('settings.iris.context')}
                  value={settings.context}
                  disabled={!s.llm.allowed}
                  options={CONTEXTS.map((v) => ({ value: v, label: t(`settings.iris.context.${v}`) }))}
                  onChange={(context) => lithe.settings.set({ iris: { context } })}
                />
              </Row>
              <Row label={t('settings.iris.idle')} description={t('settings.iris.idle.desc')}>
                <Toggle label={t('settings.iris.idle')} checked={settings.idleUnload} disabled={!s.llm.allowed} onChange={(idleUnload) => lithe.settings.set({ iris: { idleUnload } })} />
              </Row>
            </Card>
          </>
        )}

        {!light && (
          <>
            <SectionTitle>{t('iris.speech')}</SectionTitle>
            <Card>
              {s.voiceModels.map((m) => (
                <DownloadRow
                  key={m.id}
                  id={m.id}
                  state={s}
                  installed={m.installed}
                  selected={false}
                  act={act}
                  description={
                    <>
                      {t(k(`iris.speech.${m.id}`))}
                      <span className="mt-1 flex flex-wrap items-center gap-1.5">
                        {m.installed && <Badge tone="success">{t('iris.speech.installed')}</Badge>}
                        <span className="text-[11px]">
                          {irisVoiceModelInfo(m.id).file} · MIT · {bytes(m.size)}
                        </span>
                      </span>
                    </>
                  }
                />
              ))}
            </Card>
            <Note>{t('iris.speech.note')}</Note>
          </>
        )}
      </div>
    </div>
  );
}
