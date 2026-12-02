import { useCallback, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t, type TranslationKey } from '@shared/i18n';
import { IRIS_API_KEY, irisTierInfo, type IrisModel, type IrisResult, type IrisState } from '@shared/iris';
import { Button } from '@shared/ui/Button';
import { Card, Disclosure, Note, Row, SectionTitle } from '@shared/ui/Card';
import { ShieldIcon, SparkleIcon } from '@shared/ui/icons';
import { ActivityLog } from '@shared/ui/iris/ActivityLog';
import { hardwareText, ModelRows } from '@shared/ui/iris/Models';
import { AppAccessCard, PermissionsCard } from '@shared/ui/iris/Permissions';
import { VoiceCard } from '@shared/ui/iris/Voice';
import { Select } from '@shared/ui/Select';
import { Spinner } from '@shared/ui/Spinner';
import { TextField } from '@shared/ui/TextField';
import { Toggle } from '@shared/ui/Toggle';
import { bytes, ErrorLine, setSettings, useSettings } from '../../components';
import type { Navigate, SearchEntry } from '../../registry';

export const SEARCH: SearchEntry[] = [
  { page: 'iris', label: 'settings.iris', kw: 'settings.kw.iris' },
  { page: 'iris', anchor: 'pulse', label: 'settings.iris.pulse', desc: 'settings.iris.pulse.desc', kw: 'settings.kw.irisPulse' },
  { page: 'iris', anchor: 'voice', label: 'iris.voice.title', desc: 'iris.voice.wake.desc', kw: 'settings.kw.irisVoice' },
  { page: 'iris', anchor: 'models', label: 'settings.iris.models', kw: 'settings.kw.irisModels' },
  { page: 'iris', anchor: 'ide', label: 'settings.iris.ide', desc: 'settings.iris.ide.desc', kw: 'settings.kw.irisIde' },
  { page: 'iris', anchor: 'permissions', label: 'settings.iris.permissions', kw: 'settings.kw.irisPerms' },
  { page: 'iris', anchor: 'apps', label: 'iris.apps.title', desc: 'iris.apps.desc', kw: 'settings.kw.irisApps' },
  { page: 'iris', anchor: 'follow', label: 'iris.follow', kw: 'settings.kw.irisPerms' },
  { page: 'iris', anchor: 'audit', label: 'settings.iris.audit', desc: 'settings.iris.audit.desc', kw: 'settings.kw.irisLog' },
];

const lithe = window.lithe;
const k = (s: string) => s as TranslationKey;

/** Type a command and see what Iris Pulse does with it. */
function TryPulse({ onDone }: { onDone: () => void }) {
  const [text, setText] = useState('');
  const [reply, setReply] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!lithe || !text.trim() || busy) return;
    setBusy(true);
    setReply(null);
    try {
      const r = await lithe.iris.routeFast(text.trim());
      setReply({ text: r.reply, ok: r.status === 'done' });
    } finally {
      setBusy(false);
      onDone();
    }
  };
  return (
    <div className="lithe-row flex flex-col gap-2 px-4 py-3">
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <TextField
          className="min-w-0 flex-1"
          value={text}
          maxLength={500}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('settings.iris.try.placeholder')}
          aria-label={t('settings.iris.try')}
        />
        <Button type="submit" disabled={busy || !text.trim()}>
          {busy && <Spinner size={12} />}
          {t('settings.iris.try.run')}
        </Button>
      </form>
      {reply && (
        <p role="status" className={`text-[13px] [user-select:text] ${reply.ok ? 'text-text' : 'text-muted'}`}>
          {reply.text}
        </p>
      )}
    </div>
  );
}

function statusText(s: IrisState): string {
  const { llm } = s;
  const name = (id: IrisModel['id']) => irisTierInfo(id).name;
  if (!llm.enabled || !llm.allowed) return t('settings.iris.status.off');
  if (llm.status === 'port-busy') return t('settings.iris.status.portBusy');
  if (llm.suspended) return t('settings.iris.status.suspended');
  if (llm.loading) return t('settings.iris.status.loading', { model: name(llm.loading) });
  if (llm.loaded.length) return t('settings.iris.status.loaded', { models: llm.loaded.map(name).join(', ') });
  if (llm.error) return t('settings.iris.status.error', { error: llm.error });
  if (!s.models.some((m) => m.installed)) return t('settings.iris.status.noModel');
  return t(llm.runtime ? 'settings.iris.status.ready' : 'settings.iris.status.noRuntime');
}

/** Iris AI: Iris Pulse, the local models, editors, what Iris may do, and what it did. */
export function IrisPage({ navigate }: { navigate: Navigate }) {
  const settings = useSettings().iris;
  const s = useTopic<IrisState | null>(lithe?.iris, null);
  const [error, setError] = useState<string | null>(null);
  const [ide, setIde] = useState<{ text: string; backup?: string; failed?: boolean } | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  if (!s) return null;

  const off = !s.policy.enabled;
  const light = s.llm.light;
  const act = (fn: () => Promise<IrisResult>) => {
    setError(null);
    void fn().then((r) => {
      if (!r.ok) setError(r.message ?? t(k(`settings.iris.error.${r.error}`)));
      refresh();
    });
  };

  const setUpContinue = async (overwrite = false): Promise<void> => {
    const r = await lithe.iris.writeContinueConfig(overwrite);
    if (r.ok) setIde({ text: t('settings.iris.ide.done', { path: r.path }), backup: r.backup ?? undefined });
    else if (r.error === 'exists') {
      const yes = await lithe.shell.dialog({
        kind: 'confirm',
        title: t('settings.iris.ide.replace.title'),
        message: t('settings.iris.ide.replace.message', { path: r.path ?? '' }),
        confirmLabel: t('settings.iris.ide.replace'),
      });
      if (yes) await setUpContinue(true);
    } else setIde({ text: t(k(`settings.iris.ide.${r.error}`)), failed: true });
    refresh();
  };

  const levelText = !s.policy.followSecurityLevel
    ? 'settings.iris.level.custom'
    : s.policy.source === 'invalid' ? 'settings.iris.level.invalid' : off ? 'settings.iris.level.off' : s.policy.network ? 'settings.iris.level.ok' : 'settings.iris.level.offline';

  return (
    <>
      <Card>
        <Row icon={<SparkleIcon size={22} />} label={t('settings.iris.about')} description={t('settings.iris.about.desc')} />
        <Row
          icon={<ShieldIcon size={20} />}
          label={t('settings.iris.level', { level: s.policy.level, name: t(k(`inst.level.${s.policy.level}`)) })}
          description={<span className={off ? 'text-warning' : ''}>{t(levelText)}</span>}
          onClick={() => navigate('security-levels')}
        />
      </Card>

      <SectionTitle anchor="pulse">{t('settings.iris.pulse')}</SectionTitle>
      <Card>
        <Row label={t('settings.iris.pulse')} description={t('settings.iris.pulse.desc')} disabled={off}>
          <Toggle label={t('settings.iris.pulse')} checked={s.pulse.active} disabled={off} onChange={(pulse) => setSettings({ iris: { pulse } })} />
        </Row>
        {s.pulse.active && <TryPulse onDone={refresh} />}
      </Card>
      {s.pulse.active && <Note>{t('settings.iris.pulse.count', { apps: s.pulse.apps, panels: s.pulse.panels })}</Note>}

      <SectionTitle>{t('settings.iris.llm')}</SectionTitle>
      <Card>
        <Row label={t('settings.iris.llm')} description={t(light ? 'settings.iris.llm.light' : 'settings.iris.llm.desc')} disabled={off || light}>
          <Toggle label={t('settings.iris.llm')} checked={settings.llm && s.llm.allowed} disabled={off || light} onChange={(llm) => setSettings({ iris: { llm } })} />
        </Row>
        {!light && (
          <Row label={t('settings.iris.status')} description={<span className={s.llm.status === 'port-busy' || s.llm.error ? 'text-warning' : ''}>{statusText(s)}</span>} />
        )}
        {s.llm.status === 'listening' && (
          <Row label={t('settings.iris.endpoint')} description={t('settings.iris.endpoint.desc', { key: IRIS_API_KEY })}>
            <span className="font-mono text-[12px] text-text [user-select:text]">{s.llm.endpoint}</span>
          </Row>
        )}
      </Card>
      <div className="h-4" />
      <Card>
        <Row icon={<SparkleIcon size={20} />} label="IrisAI" description={t('settings.iris.app.desc')}>
          <Button onClick={() => void lithe.apps.launch('lithe:iris')}>{t('settings.iris.app.open')}</Button>
        </Row>
      </Card>

      {!light && (
        <>
          <SectionTitle anchor="voice">{t('iris.voice.title')}</SectionTitle>
          <VoiceCard
            s={s}
            voice={settings.voice}
            footer={
              <Row label={t('iris.voice.more')} description={t('iris.voice.more.desc')}>
                <Button onClick={() => void lithe.apps.launch('lithe:iris', ['permissions'])}>{t('settings.iris.app.open')}</Button>
              </Row>
            }
          />
        </>
      )}

      {!light && (
        <>
          <SectionTitle anchor="models">{t('settings.iris.models')}</SectionTitle>
          <Card>
            <ModelRows s={s} act={act} />
            <ErrorLine>{error}</ErrorLine>
          </Card>
          <Note>
            {hardwareText(s)}{' '}
            {t('settings.iris.storage', { used: bytes(s.storage.used), free: bytes(s.storage.free) })}
          </Note>
          <div className="h-4" />
          <Card>
            <Row label={t('settings.iris.context')} description={t('settings.iris.context.desc')}>
              <Select
                label={t('settings.iris.context')}
                value={settings.context}
                disabled={!s.llm.allowed}
                options={(['default', 'long16', 'long32', 'cpu'] as const).map((v) => ({ value: v, label: t(`settings.iris.context.${v}`) }))}
                onChange={(v) => setSettings({ iris: { context: v as typeof settings.context } })}
              />
            </Row>
            <Row label={t('settings.iris.idle')} description={t('settings.iris.idle.desc')}>
              <Toggle label={t('settings.iris.idle')} checked={settings.idleUnload} disabled={!s.llm.allowed} onChange={(idleUnload) => setSettings({ iris: { idleUnload } })} />
            </Row>
            <Row label={t('settings.gm.iris')} description={t('settings.gm.iris.desc')}>
              <Toggle label={t('settings.gm.iris')} checked={settings.gamingHandoff} disabled={!s.llm.allowed} onChange={(gamingHandoff) => setSettings({ iris: { gamingHandoff } })} />
            </Row>
          </Card>

          <SectionTitle anchor="ide">{t('settings.iris.ide')}</SectionTitle>
          <Card>
            <Row label={t('settings.iris.ide')} description={t('settings.iris.ide.desc')}>
              <Button disabled={!s.llm.allowed || !s.models.some((m) => m.installed)} onClick={() => void setUpContinue()}>
                {t('settings.iris.ide.button')}
              </Button>
            </Row>
            {ide && (
              <p className={`lithe-row px-4 py-2 text-[12px] [user-select:text] ${ide.failed ? 'text-danger' : 'text-muted'}`}>
                {ide.text}
                {ide.backup && <span className="block">{t('settings.iris.ide.backup', { path: ide.backup })}</span>}
              </p>
            )}
          </Card>
          <Note>{t('settings.iris.ide.note')}</Note>
        </>
      )}

      <SectionTitle anchor="permissions">{t('settings.iris.permissions')}</SectionTitle>
      <PermissionsCard s={s} perms={settings.perms} />

      <SectionTitle anchor="apps">{t('iris.apps.title')}</SectionTitle>
      <AppAccessCard s={s} />

      <SectionTitle anchor="audit">{t('settings.iris.audit')}</SectionTitle>
      <Card>
        <Disclosure label={t('settings.iris.audit')} description={t('settings.iris.audit.desc')}>
          <ActivityLog version={`${tick}:${s.policy.level}:${s.policy.followSecurityLevel}:${Object.values(s.policy.custom).join()}:${s.selected}:${s.download?.phase}:${s.llm.suspended}`} />
        </Disclosure>
      </Card>
    </>
  );
}
