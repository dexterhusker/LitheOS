import { bytes } from '@shared/ui/bytes';
import { useEffect, useState, type ReactNode } from 'react';
import { useTopic } from '@shared/app/hooks';
import { useSettings } from '@shared/app/mount';
import { FEATURES, type FeatureId, type FeatureState, type JobProgress } from '@shared/features';
import { t, type TranslationKey } from '@shared/i18n';
import type { AdminResult, EditionState, SettingsPatch } from '@shared/ipc';
import { ColorPicker } from '@shared/ui/AccentPicker';
import { Button } from '@shared/ui/Button';
import { Segmented } from '@shared/ui/Segmented';
import { Card, Row } from '@shared/ui/Card';
import { PackageIcon } from '@shared/ui/icons';
import { Meter } from '@shared/ui/Pills';
import { Spinner } from '@shared/ui/Spinner';

const lithe = window.lithe;

/** Change settings (any part; groups merge). */
export const setSettings = (patch: SettingsPatch) => lithe?.settings.set(patch);

/** Which optional parts of the system are installed. */
export function useFeatures(): FeatureState | null {
  return useTopic<FeatureState | null>(lithe?.features, null);
}

export function useEdition(): EditionState | null {
  return useTopic<EditionState | null>(lithe?.edition, null);
}

const IDLE: JobProgress = { job: null, percent: null, line: '', result: null };
export const useAdminJob = () => useTopic<JobProgress>(lithe?.adminJob, IDLE);

/**
 * An administrator action from a page: runs it, tells whether it is busy, and keeps the
 * error to show. `run` returns true when it worked.
 */
export function useAdminAction(): {
  busy: boolean;
  error: string | null;
  run: (fn: () => Promise<AdminResult | boolean>) => Promise<boolean>;
  clear: () => void;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    busy,
    error,
    clear: () => setError(null),
    run: async (fn) => {
      setBusy(true);
      setError(null);
      try {
        const r = await fn();
        const ok = r === true || (typeof r === 'object' && r.ok);
        if (!ok && typeof r === 'object' && !r.ok && r.error !== 'cancelled') setError(r.message || t('settings.failed'));
        if (r === false) setError(t('settings.failed'));
        return ok;
      } finally {
        setBusy(false);
      }
    },
  };
}

/** An error line under a card's row. */
export function ErrorLine({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <p className="lithe-row px-4 pb-3 pt-1 text-[12px] text-danger [user-select:text]">{children}</p>;
}

/** The running administrator job (install, update), with its progress. */
export function JobBar({ match }: { match: (job: string) => boolean }) {
  const job = useAdminJob();
  if (!job.job || !match(job.job)) return null;
  return (
    <div className="lithe-row flex flex-col gap-1.5 px-4 py-3">
      <div className="flex items-center gap-2 text-[12px] text-muted">
        <Spinner size={12} />
        <span className="min-w-0 flex-1 truncate">{job.line || t('settings.working')}</span>
        {job.percent !== null && <span className="tabular-nums">{job.percent}%</span>}
      </div>
      <Meter parts={[{ value: job.percent ?? 0, color: 'var(--lithe-accent)' }]} total={100} height={4} />
    </div>
  );
}

/**
 * Shows `children` when the feature is installed; otherwise a card that installs it
 * ("Install & Enable"), saying which edition normally includes it.
 */
export function FeatureGate({
  feature,
  title,
  description,
  children,
}: {
  feature: FeatureId;
  title: string;
  description: string;
  children: ReactNode;
}) {
  const features = useFeatures();
  const action = useAdminAction();
  if (!features) return null;
  if (features[feature]) return <>{children}</>;
  const edition = FEATURES[feature].edition;
  return (
    <Card>
      <Row icon={<PackageIcon size={20} />} label={title} description={description}>
        <Button variant="primary" disabled={action.busy} onClick={() => void action.run(() => lithe!.features.install(feature))}>
          {action.busy && <Spinner size={12} />}
          {t('settings.feature.install')}
        </Button>
      </Row>
      <JobBar match={(j) => j === `feature:${feature}`} />
      {edition && edition !== 'base' && (
        <p className="lithe-row px-4 py-2 text-[12px] text-muted">
          {t('settings.feature.edition', { edition: t(`inst.edition.${edition}` as TranslationKey) })}
        </p>
      )}
      <ErrorLine>{action.error}</ErrorLine>
    </Card>
  );
}

/** A row leading to a sub-page (hub pages). */
export function PageLink({ icon, label, description, onClick }: { icon: ReactNode; label: string; description?: ReactNode; onClick: () => void }) {
  return <Row icon={icon} label={label} description={description} onClick={onClick} />;
}

/** "Reset to defaults" for a page: puts a group of settings back. */
export function ResetRow({ onReset, anchor }: { onReset: () => void; anchor?: string }) {
  return (
    <Row label={t('settings.reset')} description={t('settings.reset.desc')} anchor={anchor}>
      <Button onClick={onReset}>{t('settings.reset.button')}</Button>
    </Row>
  );
}

// ------------------------------------------------------------------ formatting

export { bytes };

/** "5 min", "1 h", "Never". */
export function minutes(m: number): string {
  if (m === 0) return t('settings.never');
  if (m >= 60 && m % 60 === 0) return t('settings.hours', { count: m / 60 });
  return t('settings.minutes', { count: m });
}

/** "5 s", "1 min". */
export function seconds(s: number): string {
  if (s === 0) return t('settings.immediately');
  if (s < 60) return t('settings.seconds', { count: s });
  return minutes(s / 60);
}

export const percent = (v: number) => `${Math.round(v * 100)}%`;

/** The settings as React state that follows the system (re-exported for pages). */
export { useSettings };

/** Re-renders every `ms` while mounted (live readouts: diagnostics, battery). */
export function useTicker(ms: number): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setN((x) => x + 1), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return n;
}

/**
 * A colour that can follow the theme ('auto') or be chosen: a toggle-like pair of buttons and,
 * when choosing, LitheOS's colour picker under the row.
 */
export function ColorChoice({ label, description, value, onChange, anchor }: { label: string; description?: string; value: string; onChange: (v: string) => void; anchor?: string }) {
  const [open, setOpen] = useState(false);
  const auto = value === 'auto';
  return (
    <>
      <Row label={label} description={description} anchor={anchor}>
        <Segmented
          label={label}
          value={auto ? 'auto' : 'custom'}
          onChange={(v) => {
            if (v === 'auto') {
              onChange('auto');
              setOpen(false);
            } else setOpen(true);
          }}
          options={[
            { value: 'auto', label: t('settings.color.auto') },
            {
              value: 'custom',
              label: (
                <span className="flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded-full border border-line-strong" style={{ background: auto ? 'var(--lithe-rainbow)' : value }} />
                  {t('settings.color.custom')}
                </span>
              ),
            },
          ]}
        />
      </Row>
      {open && (
        <div className="lithe-row flex justify-end px-4 py-3">
          <ColorPicker value={auto ? '#808080' : value} onChange={onChange} onDone={() => setOpen(false)} />
        </div>
      )}
    </>
  );
}
