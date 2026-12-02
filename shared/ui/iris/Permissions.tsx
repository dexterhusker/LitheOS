import { useState } from 'react';
import { useSettings } from '../../app/mount';
import { useTopic } from '../../app/hooks';
import { APP_ACCESS, type AppAccess, type GraphApp } from '../../graph';
import { t, type TranslationKey } from '../../i18n';
import { IRIS_ACCESS, IRIS_CAPABILITIES, IRIS_CUSTOM_CAPS, type IrisAccess, type IrisPermissionsPatch, type IrisState } from '../../iris';
import type { Settings } from '../../settingsSchema';
import { Card, Note, Row } from '../Card';
import { Badge } from '../Pills';
import { Segmented } from '../Segmented';
import { Toggle } from '../Toggle';

const k = (s: string) => s as TranslationKey;
/** As the buttons read, left to right. */
const CHOICES: IrisAccess[] = [...IRIS_ACCESS].reverse();

/**
 * What Iris may do, in Settings and in IrisAI: "Iris follows security level" and then either
 * the level-capped switches, or the user's own Allow / Ask / Block. `children`: more rows.
 */
export function PermissionsCard({ s, perms, children }: { s: IrisState; perms: Settings['iris']['perms']; children?: React.ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const follow = s.policy.followSecurityLevel;
  const change = (patch: IrisPermissionsPatch) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    void window.lithe.iris
      .setPermissions(patch)
      .then((r) => {
        if (!r.ok && r.error !== 'cancelled') setError(r.message || t('settings.failed'));
      })
      .finally(() => setBusy(false));
  };
  const label = t('iris.follow');
  return (
    <>
      <Card>
        <Row label={label} description={t(follow ? 'iris.follow.on' : 'iris.follow.off')} anchor="follow">
          <Toggle label={label} checked={follow} disabled={busy} onChange={(followSecurityLevel) => change({ followSecurityLevel })} />
        </Row>
        {follow ? (
          <PermissionRows s={s} perms={perms} />
        ) : (
          IRIS_CUSTOM_CAPS.map((cap) => {
            const name = t(k(`iris.cap.${cap}`));
            return (
              <Row key={cap} label={name} description={t(k(`iris.cap.${cap}.desc`))}>
                <span data-cap={cap} className={busy ? 'pointer-events-none opacity-50' : ''}>
                  <Segmented<IrisAccess>
                    label={name}
                    value={s.policy.custom[cap]}
                    options={CHOICES.map((v) => ({ value: v, label: t(k(`iris.access.${v}`)) }))}
                    onChange={(v) => change({ capabilities: { [cap]: v } })}
                  />
                </span>
              </Row>
            );
          })
        )}
        {children}
        {error && (
          <p role="alert" className="lithe-row px-4 py-2 text-[12px] text-danger [user-select:text]">
            {error}
          </p>
        )}
      </Card>
      <Note>{t(follow ? 'settings.iris.perm.note' : 'iris.follow.off.note')}</Note>
    </>
  );
}

/** One switch each, capped by the security level. */
function PermissionRows({ s, perms }: { s: IrisState; perms: Settings['iris']['perms'] }) {
  return (
    <>
      {IRIS_CAPABILITIES.map((cap) => {
        const state = s.capabilities[cap];
        const blocked = state === 'blocked';
        const label = t(k(`settings.iris.perm.${cap}`));
        return (
          <Row
            key={cap}
            label={label}
            description={t(k(`settings.iris.perm.${cap}.desc`))}
            disabled={blocked}
            badge={
              blocked ? (
                <Badge tone="warning">{t('settings.iris.cap.blocked', { level: s.policy.level })}</Badge>
              ) : state === 'confirm' && perms[cap] ? (
                <Badge>{t('settings.iris.cap.confirm')}</Badge>
              ) : undefined
            }
          >
            {/* shown off while the level blocks it; the choice itself is kept for lower levels */}
            <Toggle label={label} checked={!blocked && perms[cap]} disabled={blocked} onChange={(v) => window.lithe?.settings.set({ iris: { perms: { [cap]: v } } })} />
          </Row>
        );
      })}
    </>
  );
}

/**
 * What Iris may do with each LitheOS app (Notes, Tasks...): Allow, Ask each time or Block, one
 * row per installed app. It narrows what the security level (or the user's own permissions)
 * allow and never widens it: where the level says no, the row says so. An app that is
 * installed gets its row at once; removing it takes the row away.
 */
export function AppAccessCard({ s }: { s: IrisState }) {
  const active = useTopic<GraphApp[]>(window.lithe?.graph.apps, []);
  const access = useSettings().iris.apps;
  // app records and installing software are held to the level like file work: from level 3 on, no
  const capped = s.policy.enabled && s.policy.source !== 'invalid' && s.policy.followSecurityLevel && s.policy.level > 2;
  const rows: GraphApp[] = [...active.filter((a) => a !== 'store'), ...(active.includes('store') ? (['store'] as const) : [])];
  return (
    <>
      <Card>
        {rows.length === 0 && <p className="lithe-row px-4 py-3 text-[12.5px] text-muted">{t('iris.apps.none')}</p>}
        {rows.map((app) => {
          const name = t(k(`iris.app.${app}`));
          return (
            <Row key={app} label={name} description={t(k(`iris.app.${app}.desc`))} disabled={capped} badge={capped ? <Badge tone="warning">{t('settings.iris.cap.blocked', { level: s.policy.level })}</Badge> : undefined}>
              <span data-app={app} className={capped ? 'pointer-events-none opacity-50' : ''}>
                <Segmented<AppAccess>
                  label={name}
                  value={capped ? 'block' : access[app]}
                  options={[...APP_ACCESS].reverse().map((v) => ({ value: v, label: t(k(`iris.access.${v}`)) }))}
                  onChange={(v) => window.lithe?.settings.set({ iris: { apps: { [app]: v } } })}
                />
              </span>
            </Row>
          );
        })}
      </Card>
      <Note>{t('iris.apps.note')}</Note>
    </>
  );
}
