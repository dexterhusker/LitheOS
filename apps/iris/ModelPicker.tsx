import { useEffect, useRef, useState, type ReactNode } from 'react';
import { t, type TranslationKey } from '@shared/i18n';
import { irisTierInfo, type IrisResult, type IrisState, type IrisTierId } from '@shared/iris';
import { bytes } from '@shared/ui/bytes';
import { Button } from '@shared/ui/Button';
import { CheckIcon, ChevronRightIcon, EjectIcon, PulseIcon, SparkleIcon } from '@shared/ui/icons';
import { canDownload, CompatBadge, downloadRunning } from '@shared/ui/iris/DownloadRow';
import { Badge, Meter } from '@shared/ui/Pills';
import { Spinner } from '@shared/ui/Spinner';

const lithe = window.lithe;
const k = (s: string) => s as TranslationKey;

/** "Iris Prism • GPU ready", or "Iris Pulse • Fast path only" without a model. */
function pillText(s: IrisState): { name: string; status: string; busy: boolean } {
  if (!s.selected) return { name: 'Iris Pulse', status: t(s.pulse.active ? 'iris.pill.pulseOnly' : 'iris.pill.off'), busy: false };
  // Iris Auto shows the tier it chose: "Iris Auto · Spark"
  const name = s.auto ? `Iris Auto · ${irisTierInfo(s.selected).name.replace(/^Iris /, '')}` : irisTierInfo(s.selected).name;
  const { llm } = s;
  if (!llm.allowed || !llm.enabled) return { name, status: t('iris.pill.off'), busy: false };
  if (llm.suspended) return { name, status: t('iris.pill.paused'), busy: false };
  if (llm.loading === s.selected) return { name, status: t('iris.pill.loading'), busy: true };
  const gpu = llm.compute === 'gpu';
  if (llm.loaded.includes(s.selected)) return { name, status: t(gpu ? 'iris.pill.gpuReady' : 'iris.pill.cpuReady'), busy: false };
  return { name, status: t('iris.pill.standby'), busy: false };
}

function Choice({ selected, disabled, onClick, children }: { selected: boolean; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onClick}
      className="flex min-w-0 flex-1 items-center gap-2 rounded-[7px] px-2 py-1.5 text-left hover:bg-hover disabled:cursor-default disabled:hover:bg-transparent"
    >
      <span className="flex w-4 shrink-0 justify-center text-accent">{selected && <CheckIcon size={14} />}</span>
      <span className="min-w-0 flex-1">{children}</span>
    </button>
  );
}

/** CPU / GPU: where models run. The choice is kept; models restart with it (services/iris/core). */
function ComputeSwitch({ state: s }: { state: IrisState }) {
  const now = s.llm.compute;
  const off = !s.llm.allowed || s.llm.light;
  const pick = (compute: 'cpu' | 'gpu') => compute !== now && lithe.settings.set({ iris: { compute } });
  const part = (value: 'cpu' | 'gpu', disabled: boolean, tip?: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={now === value}
      disabled={disabled}
      data-tip={tip}
      onClick={() => pick(value)}
      className={`h-full px-2.5 text-[11px] font-semibold disabled:cursor-default disabled:opacity-50 ${now === value ? 'bg-accent text-on-accent' : 'text-muted hover:bg-hover'}`}
    >
      {value === 'cpu' ? 'CPU' : 'GPU'}
    </button>
  );
  return (
    <div role="radiogroup" aria-label={t('iris.compute')} data-tip={t('iris.compute.tip')} className="flex h-7 shrink-0 overflow-hidden rounded-full border border-line-strong bg-surface">
      {part('cpu', off)}
      {part('gpu', off || !s.llm.gpuAvailable, s.llm.gpuAvailable ? undefined : t('iris.compute.noGpu'))}
    </div>
  );
}

/** Frees the model's memory now (RAM and the card's). Off while nothing is loaded. */
function UnloadButton({ state: s }: { state: IrisState }) {
  const [busy, setBusy] = useState(false);
  const loaded = s.llm.loaded.length > 0 || s.llm.loading !== null;
  return (
    <button
      type="button"
      aria-label={t('iris.unload')}
      data-tip={t(loaded ? 'iris.unload.tip' : 'iris.unload.none')}
      disabled={!loaded || busy}
      onClick={() => {
        setBusy(true);
        void lithe.iris.unload().finally(() => setBusy(false));
      }}
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line-strong bg-surface text-text hover:bg-hover disabled:cursor-default disabled:text-muted disabled:opacity-60 disabled:hover:bg-surface"
    >
      {busy ? <Spinner size={11} /> : <EjectIcon size={13} />}
    </button>
  );
}

export function ModelPicker({ state: s, onManage }: { state: IrisState; onManage: () => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', outside);
    window.addEventListener('keydown', esc);
    window.addEventListener('blur', () => setOpen(false), { once: true });
    return () => {
      window.removeEventListener('pointerdown', outside);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  const act = (fn: () => Promise<IrisResult>) => {
    setError(null);
    void fn().then((r) => !r.ok && setError(r.message ?? t(k(`settings.iris.error.${r.error}`))));
  };
  const choose = (tier: IrisTierId | '' | 'auto') => {
    // a zero-token request warms the model up while the question is typed (services/iris/router)
    act(() => lithe.iris.switchModel(tier));
    setOpen(false);
  };
  const pill = pillText(s);
  return (
    <div ref={box} className="relative flex items-center gap-2" data-no-drag>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('iris.picker')}
        onClick={() => setOpen(!open)}
        className="flex h-7 max-w-[280px] items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3 text-[12px] hover:bg-hover"
      >
        {pill.busy ? <Spinner size={11} /> : s.selected ? <SparkleIcon size={13} className="text-accent" /> : <PulseIcon size={13} className="text-accent" />}
        <span className="whitespace-nowrap font-semibold text-text">{pill.name}</span>
        <span className="truncate text-muted">• {pill.status}</span>
        <ChevronRightIcon size={12} className="shrink-0 rotate-90 text-muted" />
      </button>
      {s.selected && <ComputeSwitch state={s} />}
      {s.selected && <UnloadButton state={s} />}
      {open && (
        <div role="menu" className="absolute left-0 top-9 z-[60] max-h-[70vh] w-[380px] overflow-y-auto rounded-md border border-line-strong bg-popup-solid p-1.5 shadow-panel">
          {!s.llm.light && (
            <div className="flex items-center">
              <Choice selected={s.auto} disabled={!s.llm.allowed || !s.models.some((m) => m.installed)} onClick={() => choose('auto')}>
                <span className="block text-[13px] font-medium">Iris Auto</span>
                <span className="block text-[11px] text-muted">{t('iris.auto.desc')}</span>
                <span className="mt-0.5 flex flex-wrap gap-1.5">
                  <Badge tone="accent">{t('iris.auto.badge')}</Badge>
                </span>
              </Choice>
            </div>
          )}
          <div className="flex items-center">
            <Choice selected={!s.selected} disabled={!s.policy.enabled} onClick={() => choose('')}>
              <span className="block text-[13px] font-medium">Iris Pulse</span>
              <span className="mt-0.5 flex flex-wrap gap-1.5">
                <Badge>{t('settings.iris.compat.zero')}</Badge>
              </span>
            </Choice>
          </div>
          {!s.llm.light &&
            s.models.map((m) => {
              const info = irisTierInfo(m.id);
              const d = s.download?.tier === m.id ? s.download : null;
              return (
                <div key={m.id} className="flex items-center gap-1.5">
                  <Choice selected={s.selected === m.id && !s.auto} disabled={!m.installed || !s.llm.allowed} onClick={() => choose(m.id)}>
                    <span className="block text-[13px] font-medium">{info.name}</span>
                    <span className="block text-[11px] text-muted">{info.base}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      <CompatBadge tier={m.id} hardware={s.hardware} />
                      {m.recommended && <Badge tone="accent">{t('settings.iris.recommended')}</Badge>}
                      {m.residency === 'loaded' && <Badge tone="success">{t('settings.iris.inMemory')}</Badge>}
                    </span>
                    {d && (
                      <span className="mt-1 block pr-2">
                        <Meter parts={[{ value: d.received, color: d.phase === 'failed' ? 'var(--lithe-danger)' : 'var(--lithe-accent)' }]} total={d.total} height={3} label={info.name} />
                        <span className="text-[11px] text-muted">{t(k(`settings.iris.phase.${d.phase}`))}</span>
                      </span>
                    )}
                  </Choice>
                  {!m.installed && (!d || d.phase === 'paused' || d.phase === 'failed') && (
                    <Button
                      className="mr-1 shrink-0"
                      disabled={!canDownload(s) || downloadRunning(s)}
                      data-tip={bytes(info.size)}
                      onClick={() => {
                        lithe.settings.set({ iris: { llm: true } });
                        act(() => lithe.iris.downloadTier(m.id, 'start'));
                      }}
                    >
                      {t(d ? 'settings.iris.resume' : 'settings.iris.download')}
                    </Button>
                  )}
                </div>
              );
            })}
          {s.llm.light && <p className="px-2 py-1.5 text-[12px] text-muted">{t('settings.iris.llm.light')}</p>}
          {!s.policy.network && s.policy.enabled && !s.llm.light && <p className="px-2 py-1.5 text-[12px] text-warning">{t('settings.iris.error.blocked')}</p>}
          <div className="mt-1 border-t border-line pt-1">
            <button
              type="button"
              className="w-full rounded-[7px] px-2 py-1.5 text-left text-[12px] text-accent hover:bg-hover"
              onClick={() => {
                setOpen(false);
                onManage();
              }}
            >
              {t('iris.picker.manage')}
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="absolute left-0 top-9 z-[55] w-[320px] rounded-md border border-line-strong bg-popup-solid px-3 py-2 text-[12px] text-danger shadow-panel" onClick={() => setError(null)}>
          {error}
        </p>
      )}
    </div>
  );
}
