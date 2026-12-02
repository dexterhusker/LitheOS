import { useEffect, useRef, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t, type TranslationKey } from '@shared/i18n';
import type { InstallProgress } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { CheckIcon, ChevronRightIcon, CloseIcon } from '@shared/ui/icons';
import { Spinner } from '@shared/ui/Spinner';
import { useInstall } from '../InstallerApp';
import { edition, irisModel } from '../state';
import { Panel, StageTitle } from '../ui';

const lithe = window.lithe;
const IDLE: InstallProgress = { state: 'idle', step: 0, percent: 0, iris: null, copy: null, log: [], error: null, logFile: null };

const STEPS: TranslationKey[] = [
  'inst.installing.step.1',
  'inst.installing.step.2',
  'inst.installing.step.3',
  'inst.installing.step.4',
  'inst.installing.step.5',
  'inst.installing.step.6',
];
/**
 * 07 — Installing: the root helper (/usr/local/sbin/lithe-install) erases the chosen disk and
 * installs LitheOS; its progress and log stream in here. The window can't be closed meanwhile.
 */
export function InstallingStage() {
  const { s, probe } = useInstall();
  const p = useTopic<InstallProgress>(lithe?.installer.progress, IDLE);
  const [logOpen, setLogOpen] = useState(false);
  const started = useRef(false);
  const logRef = useRef<HTMLPreElement>(null);

  const start = () => {
    if (!lithe || !s.disk) return;
    started.current = true;
    void lithe.installer.install({
      disk: s.disk,
      label: s.volumeLabel,
      hostname: s.hostname,
      username: s.username,
      realName: s.name.trim(),
      password: s.password,
      timeZone: s.zone ?? 'UTC',
      keyboard: { layout: s.keyboard.layout, variant: s.keyboard.variant },
      edition: s.edition,
      addons: s.addons,
      installEmpty: s.installEmpty,
      irisPulse: s.irisPulse,
      iris: s.iris && edition(s.edition).iris !== 'locked',
      irisModel: irisModel(s, probe),
      securityLevel: s.securityLevel ?? edition(s.edition).level,
      snapshots: s.timeshift ? { every: s.timeshiftEvery, keep: s.timeshiftKeep } : null,
    });
  };

  // the confirmation on the review screen was the go-ahead
  useEffect(() => {
    if (!started.current && p.state === 'idle') start();
  }, [p.state]);

  // no closing the window in the middle of it
  useEffect(() => {
    lithe?.frame.setEdited(p.state === 'running');
    const stop = (e: BeforeUnloadEvent) => {
      if (p.state !== 'running') return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', stop);
    return () => window.removeEventListener('beforeunload', stop);
  }, [p.state]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [p.log.length, logOpen]);
  useEffect(() => {
    if (p.state === 'failed') setLogOpen(true);
  }, [p.state]);

  const done = p.state === 'done';
  const failed = p.state === 'failed';
  const disk = probe?.disks.find((d) => d.path === s.disk);
  // step 4 only downloads when a model was chosen and the level lets Iris use the network
  const downloads = !!irisModel(s, probe) && (s.securityLevel ?? edition(s.edition).level) < 4;
  const stepState = (i: number) => (done || i + 1 < p.step ? 'done' : i + 1 === p.step ? (failed ? 'failed' : 'active') : 'pending');

  return (
    <>
      <StageTitle
        title={done ? t('inst.installing.ready') : failed ? t('inst.installing.failed') : t('inst.installing.title')}
        subtitle={
          done
            ? t('inst.installing.readyText')
            : failed
              ? t('inst.installing.failedText')
              : t('inst.installing.subtitle', { edition: `LitheOS ${t(`inst.edition.${edition(s.edition).id}` as TranslationKey)}`, disk: disk?.model ?? s.disk ?? '' })
        }
      />

      <Panel>
        <div className="mb-4 flex items-center gap-3">
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-control">
            <div className={`h-full rounded-full transition-[width] duration-300 ${failed ? 'bg-danger' : 'bg-accent'}`} style={{ width: `${p.percent}%` }} />
          </div>
          <span className="w-10 text-right text-[12px] font-medium tabular-nums text-muted">{p.percent}%</span>
        </div>
        <ol className="flex flex-col gap-2">
          {STEPS.map((key, i) => {
            const st = stepState(i);
            return (
              <li key={key} className="flex items-center gap-3 text-[13px]">
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold ${
                    st === 'done'
                      ? 'bg-accent text-on-accent'
                      : st === 'failed'
                        ? 'bg-danger text-on-accent'
                        : st === 'active'
                          ? 'border-2 border-accent text-accent'
                          : 'border border-line-strong text-muted'
                  }`}
                >
                  {st === 'done' ? <CheckIcon size={12} /> : st === 'failed' ? <CloseIcon size={10} /> : st === 'active' ? <Spinner /> : i + 1}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-2">
                    <span className={st === 'pending' ? 'text-muted' : 'text-text'}>{t(i === 3 && !downloads ? 'inst.installing.step.4.pulse' : key)}</span>
                    {i === 3 && p.iris !== null && st !== 'pending' && <span className="text-[12px] font-semibold tabular-nums text-accent">{p.iris}%</span>}
                    {i === 1 && p.copy && st !== 'pending' && (
                      <span className="text-[12px] font-semibold tabular-nums text-accent">{p.copy.percent}%</span>
                    )}
                  </span>
                  {/* the file being copied right now */}
                  {i === 1 && st === 'active' && p.copy?.file && (
                    <span className="truncate text-left font-mono text-[11px] text-muted" dir="rtl">
                      <bdi>{p.copy.file}</bdi>
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
        {failed && p.error && <p className="mt-3 text-[12px] text-danger [user-select:text]">{p.error}</p>}
        <div className="mt-4 flex items-center gap-3">
          <button type="button" onClick={() => setLogOpen(!logOpen)} className="flex items-center gap-1 text-[12px] font-medium text-muted hover:text-text">
            <ChevronRightIcon size={12} className={`transition-transform ${logOpen ? 'rotate-90' : ''}`} />
            {logOpen ? t('inst.installing.hideLog') : t('inst.installing.showLog')}
          </button>
          {logOpen && p.log.length > 0 && (
            <button
              type="button"
              onClick={() => lithe?.clipboard.writeText([p.error ? `ERROR: ${p.error}` : '', ...p.log].filter(Boolean).join('\n'))}
              className="text-[12px] font-medium text-accent hover:underline"
            >
              {t('inst.installing.copyLog')}
            </button>
          )}
          {p.logFile && <span className="ml-auto text-[11px] text-muted">{t('inst.installing.logFile', { path: p.logFile })}</span>}
        </div>
        {logOpen && (
          <pre
            ref={logRef}
            className="mt-2 h-[160px] overflow-y-auto whitespace-pre-wrap rounded-[8px] bg-[var(--lithe-term-bg)] p-3 font-mono text-[11px] leading-relaxed text-[var(--lithe-term-fg)] [user-select:text]"
          >
            {p.log.length ? p.log.join('\n') : t('inst.installing.noLog')}
          </pre>
        )}
      </Panel>

      {done && (
        <div className="mt-5 flex flex-col items-center gap-2">
          <div className="flex gap-2">
            <Button onClick={() => lithe?.frame.close()}>{t('inst.installing.explore')}</Button>
            <Button variant="primary" onClick={() => lithe?.power.restart()}>
              {t('inst.installing.restart')}
            </Button>
          </div>
          <p className="text-[12px] text-muted">{t('inst.installing.removeUsb')}</p>
        </div>
      )}
      {failed && (
        <div className="mt-5 flex justify-center gap-2">
          <Button onClick={() => lithe?.frame.close()}>{t('inst.installing.close')}</Button>
          <Button variant="primary" onClick={start}>
            {t('inst.installing.retry')}
          </Button>
        </div>
      )}
    </>
  );
}
