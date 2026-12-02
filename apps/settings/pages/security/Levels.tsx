import { useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { getLanguage, t, type TranslationKey } from '@shared/i18n';
import type { SecurityPart, SecurityState } from '@shared/ipc';
import { ALLOW_OUT_RE, LEVEL_BADGES, normaliseAllowOut, SECURITY_LEVELS, SECURITY_PARTS, UNLOCK_MINUTES } from '@shared/security';
import { Button } from '@shared/ui/Button';
import { Card, Note, Row, SectionTitle } from '@shared/ui/Card';
import { ChevronRightIcon, ShieldIcon, TrashIcon } from '@shared/ui/icons';
import { Badge, Checkbox, ComingLaterPill } from '@shared/ui/Pills';
import { Spinner } from '@shared/ui/Spinner';
import { TextField } from '@shared/ui/TextField';
import { ErrorLine, useAdminAction } from '../../components';

/**
 * Privacy & Security → Security Levels: what is in force, choosing another level (lowering
 * asks for the password; leaving level 5 waits for a restart), what each part of the level
 * is doing, the temporary unlock of levels 3-4 and level 5's outgoing allowlist.
 */

const lithe = window.lithe;
const k = (s: string) => s as TranslationKey;

const NOTHING: SecurityState = {
  level: null,
  saved: null,
  pending: null,
  rebootRequired: false,
  parts: [],
  camera: true,
  usbAsk: false,
  usbGuard: false,
  blockedUsb: [],
  unlockedUntil: 0,
  allowOut: [],
  allowResolved: {},
  live: false,
  restricted: false,
  busy: false,
};

export const useSecurity = () => useTopic<SecurityState>(lithe?.security, NOTHING);

export const levelName = (n: number) => t(k(`inst.level.${n}`));

type Action = ReturnType<typeof useAdminAction>;

const AREAS = ['privileges', 'firewall', 'kernel', 'iris'] as const;

const TONES: Record<SecurityPart['state'], 'success' | 'neutral' | 'warning' | 'danger'> = {
  ok: 'success',
  off: 'neutral',
  reboot: 'warning',
  unavailable: 'warning',
  failed: 'danger',
  later: 'neutral',
};

function RestartBanner({ s }: { s: SecurityState }) {
  if (s.pending === null && !s.rebootRequired) return null;
  return (
    <Card className="mb-3">
      <Row
        label={s.pending !== null ? t('settings.sec.pending', { name: levelName(s.pending) }) : t('settings.sec.restart')}
        description={s.pending !== null ? t('settings.sec.pending.desc') : t('settings.sec.restart.desc')}
      >
        <Button variant="primary" onClick={() => lithe?.power.restart()}>
          {t('settings.sec.restart.button')}
        </Button>
      </Row>
    </Card>
  );
}

/** One level: its name; opened, what it does and the button that applies it. */
function LevelRow({ n, s, action, open, onToggle }: { n: number; s: SecurityState; action: Action; open: boolean; onToggle: () => void }) {
  const [waiver, setWaiver] = useState(false);
  const current = s.level ?? s.saved;
  const lowering = n === 0 || (current !== null && n < current);
  const badges = LEVEL_BADGES[n];
  const active = s.level === n;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setWaiver(false);
          onToggle();
        }}
        data-anchor={`level-${n}`}
        className="lithe-row flex min-h-[52px] w-full items-center gap-3 px-4 py-2 text-left hover:bg-hover"
      >
        <span className={`flex h-8 w-8 shrink-0 items-center justify-center ${active ? 'text-accent' : 'text-muted'}`}>
          <ShieldIcon size={20} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-[13px] text-text">{levelName(n)}</span>
            {active && <Badge tone="accent">{t('settings.sec.active')}</Badge>}
            {s.pending === n && <Badge tone="warning">{t('settings.sec.afterRestart')}</Badge>}
            {s.level === null && s.saved === n && <Badge tone="neutral">{t('settings.sec.chosen')}</Badge>}
          </span>
          <span className="block text-[12px] leading-snug text-muted">{t(k(`inst.level.${n}.for`))}</span>
          {/* what it breaks, in sight before it is chosen */}
          {badges && (
            <span className="mt-1 flex flex-wrap gap-1.5">
              {badges.map((b) => (
                <Badge key={b} tone="warning">
                  {t(k(b))}
                </Badge>
              ))}
            </span>
          )}
        </span>
        <ChevronRightIcon size={15} className={`shrink-0 text-muted transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>
      {open && (
        <div className="px-4 pb-4 pl-[60px]">
          <p className="text-[13px] leading-snug text-text">{t(k(`inst.level.${n}.desc`))}</p>
          <dl className="mt-3 flex flex-col gap-2">
            {AREAS.map((a) => (
              <div key={a}>
                <dt className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
                  {t(k(`inst.level.area.${a}`))}
                </dt>
                <dd className="mt-0.5 text-[12px] leading-snug text-text">{t(k(`inst.level.${n}.${a}`))}</dd>
              </div>
            ))}
          </dl>
          {lowering && !active && <p className="mt-3 text-[12px] leading-snug text-warning">{t('settings.sec.lowering')}</p>}
          {s.level === 5 && n !== 5 && <p className="mt-1 text-[12px] leading-snug text-warning">{t('settings.sec.leaving5')}</p>}
          {n === 0 && !active && (
            <div className="mt-3 rounded-[10px] border border-danger p-3">
              <Checkbox checked={waiver} onChange={setWaiver} label={<span className="text-[12px] leading-snug">{t('inst.level.0.waiver')}</span>} />
            </div>
          )}
          <div className="mt-3 flex items-center gap-2">
            <Button
              variant={n === 0 && !active ? 'danger' : active ? 'secondary' : 'primary'}
              disabled={s.busy || action.busy || (n === 0 && !active && !waiver)}
              onClick={() => void action.run(() => lithe!.security.setLevel(n))}
            >
              {action.busy && <Spinner size={12} />}
              {active ? t('settings.sec.reapply') : t('inst.level.use', { level: n })}
            </Button>
            {action.busy && <span className="text-[12px] text-muted">{t('settings.sec.applying')}</span>}
          </div>
          {active && <p className="mt-2 text-[12px] leading-snug text-muted">{t('settings.sec.reapply.desc')}</p>}
        </div>
      )}
    </div>
  );
}

function PartList({ parts }: { parts: SecurityPart[] }) {
  const sorted = SECURITY_PARTS.map((id) => parts.find((p) => p.id === id)).filter((p): p is SecurityPart => !!p);
  return (
    <>
      <SectionTitle anchor="parts">{t('settings.sec.parts')}</SectionTitle>
      <Card>
        {sorted.map((p) => (
          <Row key={p.id} label={t(k(`settings.sec.part.${p.id}`))} description={p.why ? t(k(`settings.sec.why.${p.why}`)) : undefined}>
            {p.state === 'later' ? <ComingLaterPill /> : <Badge tone={TONES[p.state]}>{t(k(`settings.sec.state.${p.state}`))}</Badge>}
          </Row>
        ))}
      </Card>
    </>
  );
}

function Unlock({ s }: { s: SecurityState }) {
  const action = useAdminAction();
  const can = (s.level === 3 || s.level === 4) && s.pending === null && !s.live;
  const until = s.unlockedUntil ? new Intl.DateTimeFormat(getLanguage(), { hour: 'numeric', minute: '2-digit' }).format(s.unlockedUntil) : null;
  return (
    <Card className="mt-3">
      <Row
        anchor="unlock"
        label={t('settings.sec.unlock')}
        description={
          until
            ? t('settings.sec.unlock.until', { time: until })
            : can
              ? t('settings.sec.unlock.desc', { count: UNLOCK_MINUTES })
              : t('settings.sec.unlock.only')
        }
      >
        {until ? (
          <Button disabled={action.busy || s.busy} onClick={() => void action.run(() => lithe!.security.relock())}>
            {t('settings.sec.unlock.relock')}
          </Button>
        ) : (
          <Button disabled={!can || action.busy || s.busy} onClick={() => void action.run(() => lithe!.security.unlock())}>
            {t('settings.sec.unlock.button')}
          </Button>
        )}
      </Row>
      <ErrorLine>{action.error}</ErrorLine>
    </Card>
  );
}

/** What a domain name is allowed as right now. */
function addresses(list: string[]): string {
  if (!list.length) return t('settings.sec.allow.pending');
  const shown = list.slice(0, 3).join(', ');
  return list.length > 3 ? t('settings.sec.allow.more', { addresses: shown, count: list.length - 3 }) : shown;
}

function AllowList({ s }: { s: SecurityState }) {
  const action = useAdminAction();
  const [spec, setSpec] = useState('');
  const value = normaliseAllowOut(spec);
  const valid = ALLOW_OUT_RE.test(value);
  return (
    <>
      <SectionTitle anchor="allow-out">{t('settings.sec.allow')}</SectionTitle>
      <Card>
        {s.allowOut.length === 0 && <Row label={t('settings.sec.allow.none')} />}
        {s.allowOut.map((a) => (
          <Row key={a} label={a} description={a in s.allowResolved ? addresses(s.allowResolved[a]!) : undefined}>
            <button
              type="button"
              aria-label={t('settings.sec.allow.remove')}
              data-tip={t('settings.sec.allow.remove')}
              disabled={action.busy}
              onClick={() => void action.run(() => lithe!.security.allowOut('del', a))}
              className="flex h-7 w-7 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-danger"
            >
              <TrashIcon size={14} />
            </button>
          </Row>
        ))}
        <Row label={t('settings.sec.allow.add')} description={t('settings.sec.allow.add.desc')}>
          <TextField value={spec} onChange={(e) => setSpec(e.target.value)} placeholder="github.com 443/tcp" aria-label={t('settings.sec.allow.add')} className="w-[200px]" invalid={!!value && !valid} />
          <Button
            disabled={!valid || action.busy || s.busy}
            onClick={() =>
              void action.run(() => lithe!.security.allowOut('add', value)).then((ok) => {
                if (ok) setSpec('');
              })
            }
          >
            {t('settings.sec.allow.button')}
          </Button>
        </Row>
        <ErrorLine>{action.error}</ErrorLine>
      </Card>
    </>
  );
}

export function SecurityLevelsPage() {
  const s = useSecurity();
  const action = useAdminAction();
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <RestartBanner s={s} />
      {s.level === null && (
        <Card className="mb-3">
          <Row label={t('settings.sec.none')} description={s.saved !== null ? t('settings.sec.none.saved', { name: levelName(s.saved) }) : t('settings.sec.none.desc')}>
            {s.saved !== null && (
              <Button variant="primary" disabled={s.busy || action.busy} onClick={() => void action.run(() => lithe!.security.setLevel(s.saved!))}>
                {t('settings.sec.apply')}
              </Button>
            )}
          </Row>
        </Card>
      )}
      <Card>
        {SECURITY_LEVELS.map((n) => (
          <LevelRow
            key={n}
            n={n}
            s={s}
            action={action}
            open={open === n}
            onToggle={() => {
              action.clear();
              setOpen(open === n ? null : n);
            }}
          />
        ))}
        <ErrorLine>{action.error}</ErrorLine>
      </Card>
      <Note>{s.live ? t('settings.sec.live') : t('settings.sec.levels.note')}</Note>
      <Unlock s={s} />
      {s.level === 5 && s.pending === null && <AllowList s={s} />}
      {s.parts.length > 0 && <PartList parts={s.parts} />}
    </>
  );
}
