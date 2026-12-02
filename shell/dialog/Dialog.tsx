import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t } from '@shared/i18n';
import type { DialogRequest } from '@shared/ipc';
import { AppIcon } from '@shared/ui/AppIcon';
import { Button } from '@shared/ui/Button';
import { LockIcon, LogoIcon } from '@shared/ui/icons';
import { Panel } from '@shared/ui/Panel';
import { TextField } from '@shared/ui/TextField';

const lithe = window.lithe;

/**
 * Small centred dialog: a confirmation (Cancel / OK), an information sheet (Get Info), a
 * password request (administrator actions) or a choice between a few buttons ("Save changes?").
 */
export function Dialog() {
  const req = useTopic<DialogRequest | null>(lithe?.shell.dialogRequest, null);
  const okRef = useRef<HTMLButtonElement>(null);
  const pwRef = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState('');

  useLayoutEffect(() => {
    setPassword('');
    const el = document.getElementById('lithe-dialog');
    if (el) {
      const r = el.getBoundingClientRect();
      lithe?.shell.setSize({ width: Math.ceil(r.width), height: Math.ceil(r.height) });
    }
    if (req?.kind === 'password') pwRef.current?.focus();
    else okRef.current?.focus();
  }, [req]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') lithe?.shell.answer(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!req) return <div id="lithe-dialog" className="h-px w-px" />;

  const cancel = (
    <Button className="flex-1" onClick={() => lithe?.shell.answer(null)}>
      {req.cancelLabel ?? t('common.cancel')}
    </Button>
  );

  return (
    <div id="lithe-dialog" className="inline-block">
      <Panel className="w-[320px]">
        <form
          className="flex flex-col items-center gap-2 px-5 pb-4 pt-5 text-center"
          onSubmit={(e) => {
            e.preventDefault();
            if (req.kind === 'password') {
              if (password) lithe?.shell.answer(password);
            } else if (req.kind === 'choice') {
              const last = req.buttons?.[req.buttons.length - 1];
              if (last) lithe?.shell.answer(last.id);
            } else lithe?.shell.answer(true);
          }}
        >
          {req.icon ? (
            <AppIcon src={req.icon} name={req.title} size={56} />
          ) : req.kind === 'password' ? (
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-control text-text">
              <LockIcon size={24} />
            </span>
          ) : (
            <LogoIcon size={48} className="text-accent" />
          )}
          <h1 className="break-words text-[14px] font-semibold">{req.title}</h1>
          {/* long ones (a command Iris asks to run) wrap, scroll and can be copied */}
          {req.message && <p className="max-h-[260px] w-full overflow-y-auto whitespace-pre-wrap break-words text-[12px] text-muted [user-select:text]">{req.message}</p>}
          {req.rows && req.rows.length > 0 && (
            <dl className="mt-1 grid w-full grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-left text-[12px]">
              {req.rows.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-right text-muted">{k}</dt>
                  <dd className="select-text break-all">{v}</dd>
                </div>
              ))}
            </dl>
          )}
          {req.kind === 'password' && (
            <div className="mt-1 w-full text-left">
              <TextField
                ref={pwRef}
                reveal
                value={password}
                invalid={!!req.error}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t('controlcentre.wifi.password')}
                aria-label={t('controlcentre.wifi.password')}
              />
              {req.error && <p className="mt-1 text-[12px] text-danger">{req.error}</p>}
            </div>
          )}
          {/* three or more choices are stacked, the default one on top (like macOS alerts) */}
          <div className={`mt-2 flex w-full gap-2 ${req.kind === 'choice' && (req.buttons?.length ?? 0) > 2 ? 'flex-col-reverse' : ''}`}>
            {req.kind === 'info' ? (
              <Button ref={okRef} type="submit" className="flex-1" variant="primary">
                {t('common.ok')}
              </Button>
            ) : req.kind === 'choice' ? (
              (req.buttons ?? []).map((b, i, all) => (
                <Button
                  key={b.id}
                  ref={i === all.length - 1 ? okRef : undefined}
                  type={i === all.length - 1 ? 'submit' : 'button'}
                  className="flex-1"
                  variant={i === all.length - 1 ? (b.danger ? 'danger' : 'primary') : b.danger ? 'danger' : 'secondary'}
                  onClick={i === all.length - 1 ? undefined : () => lithe?.shell.answer(b.id)}
                >
                  {b.label}
                </Button>
              ))
            ) : (
              <>
                {cancel}
                <Button
                  ref={okRef}
                  type="submit"
                  className="flex-1"
                  variant={req.danger ? 'danger' : 'primary'}
                  disabled={req.kind === 'password' && !password}
                >
                  {req.confirmLabel ?? t('common.ok')}
                </Button>
              </>
            )}
          </div>
        </form>
      </Panel>
    </div>
  );
}
