import { useEffect, useState } from 'react';
import { useSettings } from '@shared/app/mount';
import { useTopic } from '@shared/app/hooks';
import { t, type TranslationKey } from '@shared/i18n';
import type { AdminResult, GpuInfo, GpuLive, GraphicsInfo, GraphicsSettings } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { Card, Disclosure, KeyValues, Note, Row, SectionTitle } from '@shared/ui/Card';
import { MonitorIcon } from '@shared/ui/icons';
import { ComingLaterPill } from '@shared/ui/Pills';
import { Segmented } from '@shared/ui/Segmented';
import { Select } from '@shared/ui/Select';
import { Spinner } from '@shared/ui/Spinner';
import { Toggle } from '@shared/ui/Toggle';
import { bytes, ErrorLine, useAdminAction } from '../../components';
import type { SearchEntry } from '../../registry';

const lithe = window.lithe;

/** What the card's driver is, in words. */
function driverText(g: GpuInfo): string {
  const d = g.driver;
  if (!d) return t('settings.graphics.driver.none');
  if (d === 'nouveau') return t('settings.graphics.driver.nouveau');
  if (d === 'nvidia') return t('settings.graphics.driver.nvidia');
  if (d === 'amdgpu' || d === 'radeon') return t('settings.graphics.driver.amd', { driver: d });
  if (d === 'i915' || d === 'xe') return t('settings.graphics.driver.intel', { driver: d });
  if (g.vendor === 'virtual') return t('settings.graphics.driver.virtual', { driver: d });
  return t('settings.graphics.driver.other', { driver: d });
}

const VM_NAMES: Record<string, TranslationKey> = {
  virtualbox: 'settings.graphics.vm.virtualbox',
  vmware: 'settings.graphics.vm.vmware',
  kvm: 'settings.graphics.vm.kvm',
  other: 'settings.graphics.vm.other',
};

/**
 * Settings → System → Graphics: the cards and their drivers (NVIDIA's can be installed),
 * acceleration, the desktop effects' renderer, and a virtual machine's guest tools.
 */
export const SEARCH: SearchEntry[] = [
  { page: 'graphics', label: 'settings.graphics', kw: 'settings.kw.graphics' },
  { page: 'graphics', anchor: 'vsync', label: 'settings.graphics.vsync', kw: 'settings.kw.vsync' },
  { page: 'graphics', anchor: 'gpu-mode', label: 'settings.graphics.mode', kw: 'settings.kw.gpuMode' },
  { page: 'graphics', anchor: 'gpu-live', label: 'settings.graphics.live', kw: 'settings.kw.gpuLive' },
];

/** Laptops with two cards: which one draws the desktop. */
function GpuModeCard({ gpus }: { gpus: GraphicsInfo['gpus'] }) {
  const [mode, setMode] = useState<'hybrid' | 'dedicated' | null>(null);
  const action = useAdminAction();
  useEffect(() => void lithe?.graphics.gpuMode().then(setMode), []);
  const real = gpus.filter((g) => g.vendor !== 'virtual');
  if (real.length < 2 || !mode) return null;
  return (
    <>
      <SectionTitle anchor="gpu-mode">{t('settings.graphics.mode')}</SectionTitle>
      <Card>
        <Row label={t('settings.graphics.mode')} description={t('settings.graphics.mode.desc')}>
          <Segmented
            label={t('settings.graphics.mode')}
            value={mode}
            onChange={(m) =>
              void action.run(async () => {
                const r = await lithe!.graphics.setGpuMode(m);
                if (r.ok) setMode(m);
                return r;
              })
            }
            options={[
              { value: 'hybrid', label: t('settings.graphics.mode.hybrid') },
              { value: 'dedicated', label: t('settings.graphics.mode.dedicated') },
            ]}
          />
        </Row>
        <Row label={t('settings.graphics.mode.integrated')} description={t('settings.graphics.mode.integrated.desc')} disabled badge={<ComingLaterPill />} />
        <ErrorLine>{action.error}</ErrorLine>
      </Card>
      <Note>{t('settings.graphics.mode.note')}</Note>
    </>
  );
}

/** Temperature, fan, clock and memory of each card, live while this page is open. */
function LiveCard() {
  const live = useTopic<GpuLive[]>(lithe?.graphics.live, []);
  const action = useAdminAction();
  useEffect(() => {
    lithe?.graphics.hold(true);
    return () => lithe?.graphics.hold(false);
  }, []);
  const shown = live.filter((g) => g.temperature !== null || g.clock !== null || g.vramTotal !== null);
  return (
    <Disclosure label={t('settings.graphics.live')} description={t('settings.graphics.live.desc')} anchor="gpu-live">
      {shown.length === 0 && <Row label={t('settings.graphics.live.none')} />}
      {shown.map((g) => (
        <div key={g.slot} className="lithe-row">
          <KeyValues
            rows={[
              [t('settings.graphics.live.card'), g.name],
              ...(g.temperature !== null ? [[t('settings.graphics.live.temp'), `${g.temperature} °C`] as [string, string]] : []),
              ...(g.fan !== null ? [[t('settings.graphics.live.fan'), String(g.fan)] as [string, string]] : []),
              ...(g.clock !== null ? [[t('settings.graphics.live.clock'), `${g.clock} MHz`] as [string, string]] : []),
              ...(g.vramTotal !== null ? [[t('settings.graphics.live.vram'), `${bytes(g.vramUsed ?? 0)} / ${bytes(g.vramTotal)}`] as [string, string]] : []),
            ]}
          />
          {g.powerLevel !== null && g.powerLevelPath && (
            <Row label={t('settings.graphics.power')} description={t('settings.graphics.power.desc')}>
              <Segmented
                label={t('settings.graphics.power')}
                value={g.powerLevel as 'auto' | 'low' | 'high'}
                onChange={(level) => void action.run(() => lithe!.graphics.setPowerLevel(g.powerLevelPath!, level))}
                options={[
                  { value: 'auto', label: t('settings.graphics.auto') },
                  { value: 'low', label: t('settings.graphics.power.low') },
                  { value: 'high', label: t('settings.graphics.power.high') },
                ]}
              />
            </Row>
          )}
        </div>
      ))}
      <ErrorLine>{action.error}</ErrorLine>
    </Disclosure>
  );
}

export function GraphicsPage() {
  const settings = useSettings();
  const info = useTopic<GraphicsInfo | null>(lithe?.graphics, null);
  const [result, setResult] = useState<{ what: 'nvidia' | 'guest'; r: AdminResult } | null>(null);

  if (!info) {
    return (
      <div className="flex items-center gap-2 px-1 py-4 text-[13px] text-muted">
        <Spinner />
      </div>
    );
  }

  const set = (patch: Partial<GraphicsSettings>) => lithe?.settings.set({ graphics: patch });
  const install = async (what: 'nvidia' | 'guest') => {
    if (!lithe) return;
    setResult(null);
    const r = what === 'nvidia' ? await lithe.graphics.installNvidia() : await lithe.graphics.installGuestTools();
    if (!r.ok && r.error === 'cancelled') return;
    setResult({ what, r });
  };
  const note = (what: 'nvidia' | 'guest') =>
    result?.what === what ? (
      <p className={`px-4 pb-3 text-[12px] ${result.r.ok ? 'text-muted' : 'text-danger'}`}>
        {result.r.ok
          ? t(what === 'nvidia' ? 'settings.graphics.nvidia.done' : 'settings.graphics.vm.done')
          : `${t('settings.graphics.installFailed')}${!result.r.ok && result.r.message ? ` ${result.r.message}` : ''}`}
      </p>
    ) : null;

  const restartPending =
    settings.graphics.acceleration !== info.startedWith || (settings.graphics.compositor === 'off') !== info.startedCompositorOff;
  const now = (on: boolean) => t(on ? 'settings.graphics.now.on' : 'settings.graphics.now.off');

  return (
    <>
      <Card>
        {info.gpus.length === 0 && <Row icon={<MonitorIcon size={20} />} label={t('settings.graphics.noGpu')} />}
        {info.gpus.map((g) => (
          <div key={g.slot}>
            <Row icon={<MonitorIcon size={20} />} label={g.name} description={driverText(g)}>
              {g.vendor === 'nvidia' && info.nvidia && !info.nvidia.installed && (
                info.busy === 'nvidia' ? (
                  <span className="flex items-center gap-2 text-[12px] text-muted">
                    <Spinner /> {t('settings.graphics.installing')}
                  </span>
                ) : (
                  <Button variant="primary" disabled={info.busy !== null} onClick={() => void install('nvidia')}>
                    {t('settings.graphics.nvidia.install')}
                  </Button>
                )
              )}
            </Row>
            {g.vendor === 'nvidia' && info.nvidia && !info.nvidia.installed && (
              <p className="px-4 pb-3 pl-[60px] text-[12px] leading-snug text-muted">
                {t('settings.graphics.nvidia.about', { package: info.nvidia.package })}
              </p>
            )}
            {g.vendor === 'nvidia' && note('nvidia')}
          </div>
        ))}
      </Card>

      <SectionTitle>{t('settings.graphics.drawing')}</SectionTitle>
      <Card>
        <Row
          label={t('settings.graphics.acceleration')}
          description={`${t('settings.graphics.acceleration.desc')} ${now(info.accelerated)}`}
        >
          <Select
            label={t('settings.graphics.acceleration')}
            value={settings.graphics.acceleration}
            options={[
              { value: 'auto', label: t('settings.graphics.auto') },
              { value: 'on', label: t('settings.graphics.on') },
              { value: 'off', label: t('settings.graphics.off') },
            ]}
            onChange={(v) => set({ acceleration: v as GraphicsSettings['acceleration'] })}
          />
        </Row>
        {restartPending && (
          <Row label={t('settings.graphics.restartNeeded')} description={t('settings.display.restartNeeded.desc')}>
            <Button variant="primary" onClick={() => lithe?.system.restartShell()}>
              {t('settings.display.restart')}
            </Button>
          </Row>
        )}
        <Row
          label={t('settings.graphics.effects')}
          description={`${t('settings.graphics.effects.desc')} ${
            info.compositor === 'glx'
              ? t('settings.graphics.effects.nowGpu')
              : info.compositor === 'xrender'
                ? t('settings.graphics.effects.nowCpu')
                : t('settings.graphics.effects.none')
          }`}
        >
          <Select
            label={t('settings.graphics.effects')}
            value={settings.graphics.compositor}
            options={[
              { value: 'auto', label: t('settings.graphics.auto') },
              { value: 'glx', label: t('settings.graphics.effects.gpu') },
              { value: 'xrender', label: t('settings.graphics.effects.cpu') },
              { value: 'off', label: t('settings.graphics.effects.off') },
            ]}
            onChange={(v) => set({ compositor: v as GraphicsSettings['compositor'] })}
          />
        </Row>
        {info.compositorError && <p className="px-4 pb-3 text-[12px] text-danger">{t('settings.graphics.effects.failed')}</p>}
        <Row label={t('settings.graphics.vsync')} description={t('settings.graphics.vsync.desc')} anchor="vsync" disabled={settings.graphics.compositor === 'off'}>
          <Toggle label={t('settings.graphics.vsync')} checked={settings.graphics.vsync} onChange={(vsync) => set({ vsync })} />
        </Row>
        <Row label={t('settings.graphics.fpsLimit')} description={t('settings.graphics.fpsLimit.desc')} disabled badge={<ComingLaterPill />} />
      </Card>

      <GpuModeCard gpus={info.gpus} />
      <LiveCard />

      {info.vm && (
        <>
          <SectionTitle>{t('settings.graphics.vm')}</SectionTitle>
          <Card>
            <Row
              label={t(VM_NAMES[info.vm.kind] ?? 'settings.graphics.vm.other')}
              description={t(
                info.vm.tools === 'running'
                  ? 'settings.graphics.vm.running'
                  : info.vm.tools === 'installed'
                    ? 'settings.graphics.vm.installed'
                    : info.vm.tools === 'missing'
                      ? 'settings.graphics.vm.missing'
                      : 'settings.graphics.vm.unsupported'
              )}
            >
              {info.vm.tools === 'installed' && <Button onClick={() => lithe?.graphics.startGuestTools()}>{t('settings.graphics.vm.start')}</Button>}
              {info.vm.tools === 'missing' &&
                (info.busy === 'guest' ? (
                  <span className="flex items-center gap-2 text-[12px] text-muted">
                    <Spinner /> {t('settings.graphics.installing')}
                  </span>
                ) : (
                  <Button variant="primary" disabled={info.busy !== null} onClick={() => void install('guest')}>
                    {t('settings.graphics.vm.install')}
                  </Button>
                ))}
            </Row>
            {note('guest')}
          </Card>
        </>
      )}
    </>
  );
}
