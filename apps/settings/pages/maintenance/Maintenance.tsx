import { useEffect, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { getLanguage, t, tn, type TranslationKey } from '@shared/i18n';
import type { LogLine, MonitorSample, Snapshot, SnapshotSchedule, UpdatesState } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { Card, Note, Row, SectionTitle, SliderRow } from '@shared/ui/Card';
import { DownloadIcon, InfoIcon, PackageIcon, PulseIcon, RestartIcon, RestoreIcon } from '@shared/ui/icons';
import { Badge, Checkbox, Meter } from '@shared/ui/Pills';
import { Spinner } from '@shared/ui/Spinner';
import { TextField } from '@shared/ui/TextField';
import { bytes, ErrorLine, FeatureGate, JobBar, PageLink, useAdminAction, useEdition } from '../../components';
import type { Navigate, SearchEntry } from '../../registry';
import { LitheUpdates } from './LitheUpdates';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'maintenance', label: 'settings.maintenance', kw: 'settings.kw.maintenance' },
  { page: 'snapshots', label: 'settings.page.snapshots', kw: 'settings.kw.snapshots' },
  { page: 'snapshots', anchor: 'schedule', label: 'settings.snap.schedule' },
  { page: 'updates', label: 'settings.page.updates', kw: 'settings.kw.updates' },
  { page: 'updates', anchor: 'lithe-software', label: 'settings.lu.title', kw: 'settings.kw.litheUpdates' },
  { page: 'updates', anchor: 'lithe-history', label: 'settings.lu.history', kw: 'settings.kw.litheUpdates' },
  { page: 'diagnostics', label: 'settings.page.diagnostics', kw: 'settings.kw.diagnostics' },
  { page: 'diagnostics', anchor: 'log', label: 'settings.diag.log', kw: 'settings.kw.log' },
  { page: 'diagnostics', anchor: 'reset-all', label: 'settings.diag.reset', kw: 'settings.kw.reset' },
];

/** "Finish setting up Lithe Home": the edition's apps that couldn't be downloaded at install. */
function FinishEdition() {
  const edition = useEdition();
  const action = useAdminAction();
  const n = (edition?.pending.apt.length ?? 0) + (edition?.pending.flatpak.length ?? 0);
  if (!edition?.edition || n === 0) return null;
  return (
    <>
      <Card>
        <Row
          icon={<PackageIcon size={20} />}
          label={t('settings.ed.finish', { edition: t(`inst.edition.${edition.edition}` as TranslationKey) })}
          description={tn('settings.ed.finish.desc', n)}
        >
          <Button variant="primary" disabled={action.busy} onClick={() => void action.run(() => lithe!.edition.finish())}>
            {t('settings.ed.finishButton')}
          </Button>
        </Row>
        <JobBar match={(j) => j === 'edition'} />
        <ErrorLine>{action.error}</ErrorLine>
      </Card>
      <div className="h-4" />
    </>
  );
}

export function MaintenanceHub({ navigate }: { navigate: Navigate }) {
  const updates = useTopic<UpdatesState | null>(lithe?.updates, null);
  const pending = (updates?.apt.length ?? 0) + (updates?.flatpak.length ?? 0);
  return (
    <>
      <FinishEdition />
      <Card>
        <PageLink icon={<RestoreIcon size={20} />} label={t('settings.page.snapshots')} description={t('settings.hub.snapshots')} onClick={() => navigate('snapshots')} />
        <PageLink
          icon={<DownloadIcon size={20} />}
          label={t('settings.page.updates')}
          description={updates?.rebootRequired ? t('settings.upd.reboot') : pending ? tn('settings.upd.count', pending) : t('settings.upd.none')}
          onClick={() => navigate('updates')}
        />
        <PageLink icon={<PulseIcon size={20} />} label={t('settings.page.diagnostics')} description={t('settings.hub.diagnostics')} onClick={() => navigate('diagnostics')} />
        <PageLink icon={<InfoIcon size={20} />} label={t('settings.about')} description={t('settings.hub.about')} onClick={() => navigate('about')} />
      </Card>
    </>
  );
}

// ------------------------------------------------------------------ snapshots

const TAG_KEYS: Record<string, TranslationKey> = {
  O: 'settings.snap.tag.O',
  B: 'settings.snap.tag.B',
  H: 'settings.snap.tag.H',
  D: 'settings.snap.tag.D',
  W: 'settings.snap.tag.W',
  M: 'settings.snap.tag.M',
};

export function SnapshotsPage() {
  const snaps = useTopic<{ list: Snapshot[] | null; schedule: SnapshotSchedule | null }>(lithe?.snapshots, { list: null, schedule: null });
  const action = useAdminAction();
  const [comment, setComment] = useState('');
  const sch = snaps.schedule;
  const setSch = (patch: Partial<SnapshotSchedule>) => sch && void action.run(() => lithe!.snapshots.setSchedule({ ...sch, ...patch }));

  return (
    <FeatureGate feature="snapshots" title={t('settings.page.snapshots')} description={t('settings.snap.install')}>
      <Card>
        <Row icon={<RestoreIcon size={20} />} label={t('settings.snap.create')} description={t('settings.snap.create.desc')}>
          <TextField value={comment} onChange={(e) => setComment(e.target.value)} placeholder={t('settings.snap.comment')} aria-label={t('settings.snap.comment')} className="w-[180px]" maxLength={60} />
          <Button
            variant="primary"
            disabled={action.busy}
            onClick={() => {
              void action.run(() => lithe!.snapshots.create(comment));
              setComment('');
            }}
          >
            {t('settings.snap.createButton')}
          </Button>
        </Row>
        <JobBar match={(j) => j === 'snapshot'} />
        <ErrorLine>{action.error}</ErrorLine>
      </Card>

      <SectionTitle>{t('settings.snap.list')}</SectionTitle>
      <Card>
        {snaps.list === null ? (
          <Row label={t('settings.snap.locked')} description={t('settings.snap.locked.desc')}>
            <Button onClick={() => void action.run(() => lithe!.snapshots.load())}>{t('settings.snap.show')}</Button>
          </Row>
        ) : snaps.list.length === 0 ? (
          <Row label={t('settings.snap.none')} />
        ) : (
          snaps.list.map((s) => (
            <Row key={s.name} label={s.date} description={s.comment || undefined} badge={<span className="flex gap-1">{s.tags.map((tg) => <Badge key={tg}>{TAG_KEYS[tg] ? t(TAG_KEYS[tg]) : tg}</Badge>)}</span>}>
              <Button
                onClick={async () => {
                  const ok = await lithe?.shell.dialog({ kind: 'confirm', title: t('settings.snap.restore.title', { date: s.date }), message: t('settings.snap.restore.message'), confirmLabel: t('settings.snap.restore'), danger: true });
                  if (ok) void action.run(() => lithe!.snapshots.restore(s.name));
                }}
              >
                {t('settings.snap.restore')}
              </Button>
              <Button variant="plain" onClick={() => void action.run(() => lithe!.snapshots.remove(s.name))}>
                {t('settings.snap.delete')}
              </Button>
            </Row>
          ))
        )}
      </Card>

      {sch && (
        <>
          <SectionTitle anchor="schedule">{t('settings.snap.schedule')}</SectionTitle>
          <Card>
            <div className="lithe-row flex flex-wrap gap-5 px-4 py-3">
              {(['boot', 'hourly', 'daily', 'weekly', 'monthly'] as const).map((k) => (
                <Checkbox key={k} label={t(`settings.snap.every.${k}` as TranslationKey)} checked={sch[k]} disabled={action.busy} onChange={(v) => setSch({ [k]: v })} />
              ))}
            </div>
            <SliderRow label={t('settings.snap.keep')} value={(sch.keep - 1) / 29} onChange={(v) => setSch({ keep: Math.round(1 + v * 29) })} text={String(sch.keep)} />
          </Card>
          <Note>{t('settings.snap.note')}</Note>
        </>
      )}
    </FeatureGate>
  );
}

// ------------------------------------------------------------------ updates

export function UpdatesPage() {
  const u = useTopic<UpdatesState | null>(lithe?.updates, null);
  const action = useAdminAction();
  const total = (u?.apt.length ?? 0) + (u?.flatpak.length ?? 0);
  const security = u?.apt.filter((p) => p.security).length ?? 0;
  return (
    <>
      <LitheUpdates />
      <SectionTitle>{t('settings.upd.system')}</SectionTitle>
      <FinishEdition />
      {u?.rebootRequired && (
        <>
          <Card>
            <Row icon={<RestartIcon size={20} />} label={t('settings.upd.reboot')} description={t('settings.upd.reboot.desc')}>
              <Button variant="primary" onClick={() => lithe?.power.restart()}>
                {t('topbar.menu.restart.short')}
              </Button>
            </Row>
          </Card>
          <div className="h-4" />
        </>
      )}
      <Card>
        <Row
          icon={<DownloadIcon size={20} />}
          label={total ? tn('settings.upd.count', total) : t('settings.upd.none')}
          description={u?.checked ? t('settings.upd.checked', { when: new Date(u.checked).toLocaleString(getLanguage(), { dateStyle: 'medium', timeStyle: 'short' }) }) : undefined}
          badge={security ? <Badge tone="warning">{tn('settings.upd.security', security)}</Badge> : undefined}
        >
          {u?.checking && <Spinner />}
          <Button disabled={u?.checking || action.busy} onClick={() => void action.run(() => lithe!.updates.check())}>
            {t('settings.upd.check')}
          </Button>
          <Button variant="primary" disabled={!total || action.busy} onClick={() => void action.run(() => lithe!.updates.installAll())}>
            {t('settings.upd.install')}
          </Button>
        </Row>
        <JobBar match={(j) => j === 'updates'} />
        <ErrorLine>{action.error}</ErrorLine>
      </Card>
      {total > 0 && (
        <>
          <SectionTitle>{t('settings.upd.list')}</SectionTitle>
          <Card>
            {u!.apt.slice(0, 200).map((p) => (
              <Row key={p.name} label={p.name} description={`${p.from} → ${p.version}`} badge={p.security ? <Badge tone="warning">{t('settings.upd.securityOne')}</Badge> : undefined} />
            ))}
            {u!.flatpak.map((p) => (
              <Row key={p.id} label={p.name} description={`Flathub · ${p.version}`} />
            ))}
          </Card>
        </>
      )}
      <Note>{t('settings.upd.note')}</Note>
    </>
  );
}

// ------------------------------------------------------------------ diagnostics

export function DiagnosticsPage() {
  const m = useTopic<MonitorSample | null>(lithe?.monitor, null);
  const [log, setLog] = useState<LogLine[] | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    lithe?.monitor.hold(true);
    void lithe?.diagnostics.journal().then(setLog);
    return () => lithe?.monitor.hold(false);
  }, []);
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return (
    <>
      <SectionTitle>{t('settings.diag.now')}</SectionTitle>
      <Card>
        {!m ? (
          <Row label={t('settings.loading')}>
            <Spinner />
          </Row>
        ) : (
          <div className="lithe-row flex flex-col gap-3 px-4 py-3">
            <div className="flex items-center gap-3">
              <span className="w-[120px] text-[13px]">{t('settings.diag.cpu')}</span>
              <Meter label={t('settings.diag.cpu')} parts={[{ value: m.cpu, color: 'var(--lithe-accent)' }]} total={1} />
              <span className="w-[140px] shrink-0 text-right text-[12px] tabular-nums text-muted">{pct(m.cpu)}</span>
            </div>
            <div className="flex flex-wrap gap-1.5 pl-[132px]">
              {m.cores.map((c, i) => (
                <span key={i} className="h-6 w-2 overflow-hidden rounded-full bg-control" data-tip={`${i + 1}: ${pct(c)}`}>
                  <span className="block w-full bg-accent" style={{ height: `${c * 100}%`, marginTop: `${(1 - c) * 100}%` }} />
                </span>
              ))}
            </div>
            <div className="flex items-center gap-3">
              <span className="w-[120px] text-[13px]">{t('settings.diag.memory')}</span>
              <Meter label={t('settings.diag.memory')} parts={[{ value: m.memUsed, color: 'var(--lithe-accent)' }]} total={m.memTotal || 1} />
              <span className="w-[140px] shrink-0 whitespace-nowrap text-right text-[12px] tabular-nums text-muted">
                {bytes(m.memUsed)} / {bytes(m.memTotal)}
              </span>
            </div>
            {m.swapTotal > 0 && (
              <div className="flex items-center gap-3">
                <span className="w-[120px] text-[13px]">{t('settings.diag.swap')}</span>
                <Meter label={t('settings.diag.swap')} parts={[{ value: m.swapUsed, color: 'var(--lithe-part-swap)' }]} total={m.swapTotal} />
                <span className="w-[140px] shrink-0 whitespace-nowrap text-right text-[12px] tabular-nums text-muted">
                  {bytes(m.swapUsed)}
                  {m.zram ? ` · zram ${m.zram.compressed ? (m.zram.original / m.zram.compressed).toFixed(1) : '—'}×` : ''}
                </span>
              </div>
            )}
            <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-[12px]">
              <span className="text-muted">{t('settings.diag.disk')}</span>
              <span className="tabular-nums">↓ {bytes(m.read)}/s · ↑ {bytes(m.write)}/s</span>
              <span className="text-muted">{t('settings.diag.network')}</span>
              <span className="tabular-nums">↓ {bytes(m.rx)}/s · ↑ {bytes(m.tx)}/s</span>
              <span className="text-muted">{t('settings.diag.uptime')}</span>
              <span className="tabular-nums">{t('settings.diag.uptime.value', { h: Math.floor(m.uptime / 3600), m: Math.floor((m.uptime % 3600) / 60) })}</span>
            </div>
          </div>
        )}
      </Card>

      <SectionTitle anchor="log">{t('settings.diag.log')}</SectionTitle>
      <Card>
        {log === null ? (
          <Row label={t('settings.loading')}>
            <Spinner />
          </Row>
        ) : log.length === 0 ? (
          <Row label={t('settings.diag.log.none')} />
        ) : (
          <pre className="lithe-row max-h-[260px] overflow-auto whitespace-pre-wrap px-4 py-3 font-mono text-[11px] leading-relaxed text-text [user-select:text]">
            {log.map((l) => `${l.time}  ${l.unit}: ${l.message}`).join('\n')}
          </pre>
        )}
        <Row label={t('settings.diag.report')} description={t('settings.diag.report.desc')}>
          <Button
            onClick={() =>
              void lithe?.diagnostics.copyReport().then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              })
            }
          >
            {copied ? t('settings.keys.copied') : t('settings.diag.report.copy')}
          </Button>
        </Row>
      </Card>

      <SectionTitle anchor="reset-all">{t('settings.diag.reset')}</SectionTitle>
      <Card>
        <Row label={t('settings.diag.reset')} description={t('settings.diag.reset.desc')}>
          <Button variant="danger" onClick={() => void lithe?.diagnostics.resetSettings()}>
            {t('settings.diag.reset.button')}
          </Button>
        </Row>
      </Card>
    </>
  );
}
