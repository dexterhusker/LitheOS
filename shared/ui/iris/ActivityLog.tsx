import { useEffect, useState } from 'react';
import { getLanguage, t, type TranslationKey } from '../../i18n';
import { irisTierInfo, isIrisTier, type IrisAudit, type IrisAuditEntry } from '../../iris';
import { Badge } from '../Pills';
import { Segmented } from '../Segmented';

const k = (s: string) => s as TranslationKey;

export type LogFilter = 'all' | 'pulse' | 'voice' | 'models';

export const matchesFilter = (e: IrisAuditEntry, filter: LogFilter): boolean =>
  filter === 'all' ? true : filter === 'pulse' ? e.engine === 'iris-pulse' : filter === 'voice' ? e.source === 'voice' : isIrisTier(e.engine);

/**
 * The action ledger, newest first. `version`: read it again when this changes. `filters`:
 * offer to show only Iris Pulse's, spoken or the models' actions.
 */
export function ActivityLog({ version, limit = 50, filters = false, maxHeight = 320 }: { version: unknown; limit?: number; filters?: boolean; maxHeight?: number }) {
  const [log, setLog] = useState<IrisAudit | null>(null);
  const [filter, setFilter] = useState<LogFilter>('all');
  useEffect(() => {
    let live = true;
    void window.lithe?.iris.audit(limit).then((a) => live && setLog(a));
    return () => {
      live = false;
    };
  }, [version, limit]);
  const time = new Intl.DateTimeFormat(getLanguage(), { dateStyle: 'short', timeStyle: 'medium' });
  const engine = (e: IrisAuditEntry['engine']) => (e === 'user' || e === 'system' ? t(k(`settings.iris.audit.engine.${e}`)) : e === 'iris-pulse' ? 'Iris Pulse' : irisTierInfo(e).name);
  if (!log) return null;
  const entries = log.entries.filter((e) => matchesFilter(e, filter));
  return (
    <div className="lithe-row flex flex-col">
      {filters && (
        <div className="border-b border-line px-4 py-2">
          <Segmented<LogFilter>
            label={t('iris.log.filter')}
            value={filter}
            onChange={setFilter}
            options={(['all', 'pulse', 'voice', 'models'] as const).map((v) => ({ value: v, label: t(k(`iris.log.filter.${v}`)) }))}
          />
        </div>
      )}
      {!log.intact && <p className="px-4 py-2 text-[12px] text-danger">{t('settings.iris.audit.tampered')}</p>}
      {!entries.length && <p className="px-4 py-3 text-[12px] text-muted">{t('settings.iris.audit.empty')}</p>}
      <ul className="overflow-y-auto" style={{ maxHeight }}>
        {entries.map((e, i) => (
          <li key={`${e.time}-${i}`} className="border-t border-line px-4 py-1.5 first:border-t-0">
            <p className="flex items-center gap-1.5">
              <span className="min-w-0 truncate font-mono text-[12px] text-text [user-select:text]" data-tip={e.target || undefined}>
                {e.action} {e.target}
              </span>
              {e.source && <Badge tone={e.source === 'voice' ? 'accent' : 'neutral'}>{t(k(`iris.log.source.${e.source}`))}</Badge>}
            </p>
            <p className="text-[11px] text-muted">
              {time.format(new Date(e.time))} · {engine(e.engine)} · {t(k(`settings.iris.audit.approval.${e.approval}`))} ·{' '}
              <span className={e.result === 'done' ? '' : 'text-warning'}>{t(k(`settings.iris.audit.result.${e.result}`))}</span>
              {e.policy && <> · {t(k(`iris.log.policy.${e.policy}`))}</>}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
