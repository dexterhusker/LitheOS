import { useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t } from '@shared/i18n';
import type { AppInfo, StartupEntry } from '@shared/ipc';
import { AppIcon } from '@shared/ui/AppIcon';
import { Button } from '@shared/ui/Button';
import { Card, Note, Row, SectionTitle } from '@shared/ui/Card';
import { TrashIcon } from '@shared/ui/icons';
import { Select } from '@shared/ui/Select';
import { TextField } from '@shared/ui/TextField';
import { Toggle } from '@shared/ui/Toggle';
import type { SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [{ page: 'startup', label: 'settings.page.startup', kw: 'settings.kw.startup' }];

const DELAYS = [0, 5, 15, 30, 60];

export function StartupPage() {
  const entries = useTopic<StartupEntry[]>(lithe?.startup, []);
  const apps = useTopic<AppInfo[]>(lithe?.apps, []);
  const [app, setApp] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const installed = apps.filter((a) => !a.id.startsWith('lithe:') && !entries.some((e) => e.id === a.id));

  return (
    <>
      <Card>
        {entries.length === 0 && <Row label={t('settings.su.none')} description={t('settings.su.none.desc')} />}
        {entries.map((e) => (
          <Row key={e.id} icon={<AppIcon src={e.icon} name={e.name} size={28} />} label={e.name} description={e.comment || e.command}>
            <Select
              label={t('settings.su.delay')}
              value={String(e.delay)}
              onChange={(v) => void lithe?.startup.setDelay(e.id, Number(v))}
              options={DELAYS.map((d) => ({ value: String(d), label: d === 0 ? t('settings.su.atOnce') : t('settings.su.after', { s: d }) }))}
            />
            {!e.system && (
              <button type="button" aria-label={t('settings.su.remove')} data-tip={t('settings.su.remove')} onClick={() => void lithe?.startup.remove(e.id)} className="flex h-7 w-7 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-danger">
                <TrashIcon size={14} />
              </button>
            )}
            <Toggle label={e.name} checked={e.enabled} onChange={(on) => void lithe?.startup.setEnabled(e.id, on)} />
          </Row>
        ))}
      </Card>
      <Note>{t('settings.su.note')}</Note>

      <SectionTitle>{t('settings.su.add')}</SectionTitle>
      <Card>
        <Row label={t('settings.su.addApp')}>
          <Select label={t('settings.su.addApp')} value={app} placeholder={t('settings.su.chooseApp')} onChange={setApp} options={installed.map((a) => ({ value: a.id, label: a.name }))} />
          <Button
            disabled={!app}
            onClick={() => {
              if (app) void lithe?.startup.add('', '', app);
              setApp(null);
            }}
          >
            {t('settings.su.addButton')}
          </Button>
        </Row>
        <Row label={t('settings.su.addCommand')} description={t('settings.su.addCommand.desc')}>
          <TextField value={name} onChange={(e) => setName(e.target.value)} placeholder={t('settings.su.name')} aria-label={t('settings.su.name')} className="w-[130px]" />
          <TextField value={command} onChange={(e) => setCommand(e.target.value)} placeholder={t('settings.su.command')} aria-label={t('settings.su.command')} className="w-[180px]" />
          <Button
            disabled={!name.trim() || !command.trim()}
            onClick={() => {
              void lithe?.startup.add(name.trim(), command.trim());
              setName('');
              setCommand('');
            }}
          >
            {t('settings.su.addButton')}
          </Button>
        </Row>
      </Card>
    </>
  );
}
