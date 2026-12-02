import { useEffect, useRef, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { getLanguage, t, tn, type TranslationKey } from '@shared/i18n';
import type { LitheUpdatePhase, LitheUpdateState } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { Card, Note, Row, SectionTitle } from '@shared/ui/Card';
import { DownloadIcon, RefreshIcon, RestartIcon, TerminalIcon } from '@shared/ui/icons';
import { Badge, Meter } from '@shared/ui/Pills';
import { Spinner } from '@shared/ui/Spinner';
import { TextField } from '@shared/ui/TextField';
import { ErrorLine, useAdminAction } from '../../components';

const lithe = window.lithe;

/** The command that gives an older install the Updates feature (its lithe-admin doesn't know the update verb yet). */
const ONE_TIME = 'cd ~/LitheOS && git pull && bash scripts/deploy-live.sh';

const STEPS: LitheUpdatePhase[] = ['tools', 'pull', 'install', 'build', 'deploy', 'done'];

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(getLanguage(), { dateStyle: 'medium', timeStyle: 'short' }) : null);

/** Settings → Maintenance → Updates: LitheOS itself (the desktop's apps, system and shared code). */
export function LitheUpdates() {
  const s = useTopic<LitheUpdateState | null>(lithe?.litheUpdate, null);
  const action = useAdminAction();
  const [path, setPath] = useState<string | null>(null);
  const [remote, setRemote] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const logEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void lithe?.litheUpdate.refresh();
  }, []);
  // the newest line stays in view while a build runs
  const lines = s?.job.log.length ?? 0;
  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: 'nearest' });
  }, [lines]);

  if (!s) return null;
  const { installed, repo, check, job } = s;
  const busy = job.busy || check.busy || action.busy;
  const step = STEPS.indexOf(job.phase);
  const showLog = job.log.length > 0 && job.phase !== 'idle';
  const pathValue = path ?? repo.path;
  const remoteValue = remote ?? repo.remote;
  const version = installed.version
    ? `${installed.version}${installed.commit ? ` · ${installed.commit}` : ''}`
    : t('settings.lu.unknown');

  const save = async () => {
    const ok = await action.run(() => lithe!.litheUpdate.setRepo({ path: pathValue.trim(), remote: remoteValue.trim() }));
    if (ok) {
      setPath(null);
      setRemote(null);
      setEditing(false);
    }
  };

  return (
    <>
      <SectionTitle anchor="lithe-software">{t('settings.lu.title')}</SectionTitle>
      <Card>
        <Row
          icon={<DownloadIcon size={20} />}
          label={t('settings.lu.version', { version })}
          description={[when(installed.date) && t('settings.lu.built', { when: when(installed.date)! }), check.at && !check.error && check.behind === 0 && t('settings.lu.current')]
            .filter(Boolean)
            .join(' · ')}
          badge={check.behind > 0 ? <Badge tone="accent">{tn('settings.lu.behind', check.behind)}</Badge> : undefined}
        >
          {check.busy && <Spinner />}
          <Button disabled={busy} onClick={() => void action.run(() => lithe!.litheUpdate.check())}>
            {t('settings.lu.check')}
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void action.run(() => lithe!.litheUpdate.install())}>
            {job.busy && <Spinner size={12} />}
            {t('settings.lu.install')}
          </Button>
        </Row>
        {check.error && <ErrorLine>{check.error}</ErrorLine>}
        {check.incoming.length > 0 && (
          <div className="lithe-row flex flex-col gap-1 px-4 py-3">
            <span className="text-[12px] text-muted">{t('settings.lu.incoming')}</span>
            {check.incoming.map((c) => (
              <span key={c.hash} className="flex gap-2 text-[12px] [user-select:text]">
                <span className="shrink-0 font-mono text-muted">{c.hash.slice(0, 7)}</span>
                <span className="min-w-0 break-words">{c.subject}</span>
              </span>
            ))}
          </div>
        )}

        {(job.phase !== 'idle' || showLog) && (
          <div className="lithe-row flex flex-col gap-2 px-4 py-3">
            <div className="flex items-center gap-2 text-[12px] text-muted">
              {job.busy ? <Spinner size={12} /> : <TerminalIcon size={13} />}
              <span className="min-w-0 flex-1 truncate">{t(`settings.lu.phase.${job.phase}` as TranslationKey)}</span>
              {job.phase === 'done' && <Badge tone="success">{t('settings.lu.done')}</Badge>}
              {job.phase === 'failed' && <Badge tone="warning">{t('settings.lu.failed')}</Badge>}
            </div>
            {job.busy && <Meter parts={[{ value: Math.max(0, step), color: 'var(--lithe-accent)' }]} total={STEPS.length - 1} height={4} label={t('settings.lu.title')} />}
            {showLog && (
              <pre className="m-0 max-h-[220px] overflow-auto whitespace-pre-wrap break-all rounded-sm bg-bg px-2.5 py-2 font-mono text-[11px] leading-relaxed text-text [user-select:text]">
                {job.log.join('\n')}
                <div ref={logEnd} />
              </pre>
            )}
          </div>
        )}
        {job.error && <ErrorLine>{job.error}</ErrorLine>}
        <ErrorLine>{action.error}</ErrorLine>
        {job.phase === 'done' && (
          <Row icon={<RestartIcon size={20} />} label={t('settings.lu.restart')} description={t('settings.lu.restart.desc')}>
            <Button variant="primary" onClick={() => lithe?.litheUpdate.restart()}>
              {t('settings.lu.restart.button')}
            </Button>
          </Row>
        )}
      </Card>
      {job.needsHelper && (
        <Note>
          {t('settings.lu.oneTime')}
          <code className="mt-1 block select-text rounded-sm bg-bg px-2 py-1 font-mono text-[12px]">{ONE_TIME}</code>
        </Note>
      )}
      {repo.dirty && <Note>{t('settings.lu.dirty')}</Note>}
      {(!s.tools.git || !s.tools.node || !s.tools.npm) && <Note>{t('settings.lu.tools')}</Note>}

      <div className="h-3" />
      <Card>
        <Row
          icon={<RefreshIcon size={20} />}
          label={t('settings.lu.source')}
          description={repo.exists ? `${repo.path}${repo.branch ? ` · ${repo.branch}` : ''}${repo.head ? ` · ${repo.head}` : ''}` : t('settings.lu.source.none', { path: repo.path })}
        >
          <Button disabled={busy} onClick={() => setEditing(!editing)}>
            {t(editing ? 'common.cancel' : 'settings.lu.source.edit')}
          </Button>
        </Row>
        {repo.remote && !editing && <p className="lithe-row m-0 break-all px-4 pb-3 text-[12px] text-muted [user-select:text]">{repo.remote}</p>}
        {editing && (
          <div className="lithe-row flex flex-col gap-2 px-4 py-3">
            <label className="flex flex-col gap-1 text-[12px] text-muted">
              {t('settings.lu.source.path')}
              <TextField value={pathValue} onChange={(e) => setPath(e.target.value)} aria-label={t('settings.lu.source.path')} placeholder="~/LitheOS" maxLength={400} />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-muted">
              {t('settings.lu.source.remote')}
              <TextField value={remoteValue} onChange={(e) => setRemote(e.target.value)} aria-label={t('settings.lu.source.remote')} placeholder="https://…/LitheOS.git" maxLength={300} />
            </label>
            <div className="flex justify-end">
              <Button variant="primary" disabled={action.busy} onClick={() => void save()}>
                {t('settings.lu.source.save')}
              </Button>
            </div>
          </div>
        )}
      </Card>
      <Note>{t('settings.lu.note')}</Note>
      <div className="h-4" />
    </>
  );
}
