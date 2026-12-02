import { useEffect, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t } from '@shared/i18n';
import type { AccountInfo } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { Card, Row, SectionTitle } from '@shared/ui/Card';
import { TextField } from '@shared/ui/TextField';
import { Avatar } from '@shared/ui/Avatar';
import { UsersIcon } from '@shared/ui/icons';
import { Toggle } from '@shared/ui/Toggle';
import { PageLink, setSettings, useEdition, useSettings } from '../../components';
import type { Navigate, SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'account', label: 'settings.account', kw: 'settings.kw.account' },
  { page: 'account', anchor: 'password', label: 'settings.account.changePassword', kw: 'settings.kw.password' },
  { page: 'account', anchor: 'auto-login', label: 'settings.ls.skipAtStart', desc: 'settings.ls.skipAtStart.desc', kw: 'settings.kw.autoLogin' },
];

/** Signing in: other people's accounts, starting without the password. */
function SignIn({ navigate }: { navigate: Navigate }) {
  const s = useSettings();
  const edition = useEdition();
  return (
    <>
      <SectionTitle>{t('settings.account.signIn')}</SectionTitle>
      <Card>
        {edition?.installed && (
          <Row label={t('settings.ls.skipAtStart')} description={t('settings.ls.skipAtStart.desc')} anchor="auto-login">
            <Toggle label={t('settings.ls.skipAtStart')} checked={s.lockscreen.skipAtStart} onChange={(skipAtStart) => setSettings({ lockscreen: { skipAtStart } })} />
          </Row>
        )}
        <PageLink icon={<UsersIcon size={20} />} label={t('settings.page.users')} description={t('settings.hub.users')} onClick={() => navigate('users')} />
      </Card>
    </>
  );
}

export function AccountPage({ navigate }: { navigate: Navigate }) {
  const account = useTopic<AccountInfo | null>(lithe?.account, null);
  const [name, setName] = useState('');
  const [nameSaved, setNameSaved] = useState<boolean | null>(null);
  const [pw, setPw] = useState({ current: '', next: '', again: '' });
  const [pwResult, setPwResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // the field follows the saved name (also when it changes elsewhere)
  const savedName = account?.realName;
  useEffect(() => {
    if (savedName !== undefined) setName(savedName);
  }, [savedName]);

  const saveName = async () => {
    if (!lithe) return;
    setNameSaved(await lithe.account.setRealName(name.trim()));
  };

  const mismatch = pw.again.length > 0 && pw.next !== pw.again;
  const changePassword = async () => {
    if (!lithe || mismatch || !pw.next) return;
    setBusy(true);
    setPwResult(null);
    const res = await lithe.account.changePassword(pw.current, pw.next);
    setBusy(false);
    if (res.ok) {
      setPw({ current: '', next: '', again: '' });
      setPwResult({ ok: true, text: t('settings.account.passwordChanged') });
    } else {
      setPwResult({
        ok: false,
        text:
          res.error === 'wrong'
            ? t('settings.account.wrongPassword')
            : res.error === 'weak'
              ? t('settings.account.weakPassword', { reason: res.message ?? '' })
              : t('settings.account.passwordFailed'),
      });
    }
  };

  return (
    <>
      <Card>
        <div className="flex items-center gap-4 px-4 py-4">
          <Avatar account={account} size={72} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[18px] font-semibold">{account?.realName || account?.username}</div>
            <div className="text-[13px] text-muted">{account?.username}</div>
          </div>
          <Button onClick={() => void lithe?.account.choosePicture()}>{t('settings.account.changePicture')}</Button>
        </div>
        <Row label={t('settings.account.name')} description={nameSaved === false ? <span className="text-danger">{t('settings.account.nameFailed')}</span> : undefined}>
          <TextField
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setNameSaved(null);
            }}
            aria-label={t('settings.account.name')}
            className="w-[220px]"
            onKeyDown={(e) => e.key === 'Enter' && void saveName()}
          />
          <Button variant="primary" disabled={!name.trim() || name.trim() === account?.realName} onClick={() => void saveName()}>
            {t('settings.save')}
          </Button>
        </Row>
      </Card>

      <SectionTitle anchor="password">{t('settings.account.password')}</SectionTitle>
      <Card>
        <form
          className="flex flex-col gap-3 px-4 py-4"
          onSubmit={(e) => {
            e.preventDefault();
            void changePassword();
          }}
        >
          {(['current', 'next', 'again'] as const).map((k) => (
            <label key={k} className="flex items-center gap-3">
              <span className="w-[170px] shrink-0 text-[13px]">{t(`settings.account.pw.${k}`)}</span>
              <TextField
                reveal
                className="flex-1"
                value={pw[k]}
                invalid={k === 'again' && mismatch}
                onChange={(e) => {
                  setPw({ ...pw, [k]: e.target.value });
                  setPwResult(null);
                }}
                aria-label={t(`settings.account.pw.${k}`)}
              />
            </label>
          ))}
          <div className="flex items-center justify-end gap-3">
            {mismatch && <span className="mr-auto text-[12px] text-danger">{t('settings.account.mismatch')}</span>}
            {pwResult && <span className={`mr-auto text-[12px] ${pwResult.ok ? 'text-success' : 'text-danger'}`}>{pwResult.text}</span>}
            <Button variant="primary" type="submit" disabled={busy || !pw.current || !pw.next || mismatch || pw.next !== pw.again}>
              {t('settings.account.changePassword')}
            </Button>
          </div>
        </form>
      </Card>
      <SignIn navigate={navigate} />
    </>
  );
}
