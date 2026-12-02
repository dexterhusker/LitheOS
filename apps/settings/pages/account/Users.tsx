import { useEffect, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t } from '@shared/i18n';
import type { LocalUser } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { Card, Note, Row, SectionTitle } from '@shared/ui/Card';
import { UserIcon } from '@shared/ui/icons';
import { Badge, Checkbox, ComingLaterPill } from '@shared/ui/Pills';
import { TextField } from '@shared/ui/TextField';
import { Toggle } from '@shared/ui/Toggle';
import { ErrorLine, useAdminAction } from '../../components';
import type { SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [{ page: 'users', label: 'settings.page.users', kw: 'settings.kw.users' }];

const validName = (u: string) => /^[a-z_][a-z0-9_-]{0,30}$/.test(u) && !['root', 'daemon', 'bin', 'sys', 'live'].includes(u);
const nameFrom = (real: string) =>
  (real.trim().split(/\s+/)[0] ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/^[^a-z_]+/, '')
    .slice(0, 31);

export function UsersPage() {
  const users = useTopic<LocalUser[]>(lithe?.users, []);
  const action = useAdminAction();
  const [form, setForm] = useState({ open: false, real: '', name: '', nameEdited: false, password: '', admin: false });
  useEffect(() => void lithe?.users.refresh(), []);
  const name = form.nameEdited ? form.name : nameFrom(form.real);
  const taken = users.some((u) => u.name === name);
  const can = validName(name) && !taken && form.password.length >= 1;

  return (
    <>
      <Card>
        {users.map((u) => (
          <Row
            key={u.name}
            icon={<UserIcon size={20} />}
            label={u.realName || u.name}
            description={u.name}
            badge={u.current ? <Badge tone="accent">{t('settings.users.you')}</Badge> : undefined}
          >
            <span className="text-[12px] text-muted">{t('settings.users.admin')}</span>
            <Toggle
              label={t('settings.users.admin')}
              checked={u.admin}
              // nobody removes their own rights from here (they'd lose access to this page's actions)
              disabled={u.current || action.busy}
              onChange={(on) => void action.run(() => lithe!.users.setAdmin(u.name, on))}
            />
            {!u.current && (
              <Button
                variant="plain"
                onClick={async () => {
                  const ok = await lithe?.shell.dialog({
                    kind: 'confirm',
                    title: t('settings.users.remove.title', { name: u.realName || u.name }),
                    message: t('settings.users.remove.message'),
                    confirmLabel: t('settings.users.remove'),
                    danger: true,
                  });
                  if (ok) void action.run(() => lithe!.users.remove(u.name));
                }}
              >
                {t('settings.users.remove')}
              </Button>
            )}
          </Row>
        ))}
        <ErrorLine>{action.error}</ErrorLine>
      </Card>

      <SectionTitle>{t('settings.users.add')}</SectionTitle>
      <Card>
        {!form.open ? (
          <Row label={t('settings.users.add')} description={t('settings.users.add.desc')}>
            <Button variant="primary" onClick={() => setForm({ ...form, open: true })}>
              {t('settings.users.addButton')}
            </Button>
          </Row>
        ) : (
          <form
            className="lithe-row flex flex-col gap-2 px-4 py-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!can) return;
              const ok = await action.run(() => lithe!.users.add(name, form.real.trim(), form.password, form.admin));
              if (ok) setForm({ open: false, real: '', name: '', nameEdited: false, password: '', admin: false });
            }}
          >
            <TextField autoFocus value={form.real} onChange={(e) => setForm({ ...form, real: e.target.value })} placeholder={t('settings.users.realName')} aria-label={t('settings.users.realName')} />
            <TextField
              value={name}
              invalid={!!name && (!validName(name) || taken)}
              onChange={(e) => setForm({ ...form, name: e.target.value, nameEdited: true })}
              placeholder={t('settings.users.username')}
              aria-label={t('settings.users.username')}
            />
            {taken && <span className="text-[12px] text-danger">{t('settings.users.taken')}</span>}
            <TextField reveal value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder={t('settings.users.password')} aria-label={t('settings.users.password')} />
            <Checkbox label={t('settings.users.makeAdmin')} checked={form.admin} onChange={(admin) => setForm({ ...form, admin })} />
            <div className="flex justify-end gap-2">
              <Button onClick={() => setForm({ ...form, open: false })}>{t('common.cancel')}</Button>
              <Button variant="primary" type="submit" disabled={!can || action.busy}>
                {t('settings.users.create')}
              </Button>
            </div>
          </form>
        )}
      </Card>
      <div className="h-4" />
      <Card>
        <Row label={t('settings.users.switch')} description={t('settings.users.switch.desc')} disabled badge={<ComingLaterPill />} />
      </Card>
      <Note>{t('settings.users.note')}</Note>
    </>
  );
}
