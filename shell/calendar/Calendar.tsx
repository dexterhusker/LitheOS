import { useCallback, useMemo, useState } from 'react';
import { useEscapeToClose, useNow, useOnShown } from '@shared/app/hooks';
import { useSettings } from '@shared/app/mount';
import { getLanguage, t } from '@shared/i18n';
import { ChevronLeftIcon, ChevronRightIcon } from '@shared/ui/icons';
import { Panel } from '@shared/ui/Panel';

/** Calendar popup: today's date and a month view. */
export function Calendar() {
  const now = useNow();
  const lang = getLanguage();
  const [month, setMonth] = useState(() => new Date(now.getFullYear(), now.getMonth(), 1));
  useOnShown(useCallback(() => setMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1)), []));
  useEscapeToClose();

  // 0 = Sunday, 1 = Monday (Settings → Time & Language → Region & formats)
  const first = useSettings().time.weekStart === 'sunday' ? 0 : 1;
  const weekdays = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(lang, { weekday: 'narrow' });
    // 2023-01-01 was a Sunday
    return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(2023, 0, 1 + ((first + i) % 7))));
  }, [lang, first]);

  const days = useMemo(() => {
    const start = new Date(month);
    start.setDate(1 - ((month.getDay() - first + 7) % 7));
    return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  }, [month, first]);

  const isToday = (d: Date) => d.toDateString() === now.toDateString();
  const title = month.toLocaleDateString(lang, { month: 'long', year: 'numeric' });
  const today = now.toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const shift = (n: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + n, 1));

  return (
    <Panel className="w-[284px]">
      <div className="p-3">
        <div className="px-1 pb-2 text-[13px] font-semibold first-letter:uppercase">{today}</div>
        <div className="flex items-center justify-between px-1 pb-1">
          <button
            type="button"
            className="rounded-[6px] px-1 text-[13px] font-semibold first-letter:uppercase hover:bg-hover"
            onClick={() => setMonth(new Date(now.getFullYear(), now.getMonth(), 1))}
            data-tip={t('calendar.today')}
          >
            {title}
          </button>
          <div className="flex">
            <button
              type="button"
              className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-hover"
              onClick={() => shift(-1)}
              aria-label={t('calendar.previous')}
            >
              <ChevronLeftIcon size={14} />
            </button>
            <button
              type="button"
              className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-hover"
              onClick={() => shift(1)}
              aria-label={t('calendar.next')}
            >
              <ChevronRightIcon size={14} />
            </button>
          </div>
        </div>
        <div className="grid grid-cols-7 text-center text-[11px] font-medium text-muted">
          {weekdays.map((w, i) => (
            <span key={i} className="py-1">
              {w}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-7 text-center text-[12px] tabular-nums">
          {days.map((d) => (
            <span key={d.toISOString()} className="flex items-center justify-center py-[3px]">
              <span
                className={`flex h-7 w-7 items-center justify-center rounded-full ${
                  isToday(d)
                    ? 'bg-accent font-semibold text-on-accent'
                    : d.getMonth() === month.getMonth()
                      ? 'text-text'
                      : 'text-muted opacity-60'
                }`}
              >
                {d.getDate()}
              </span>
            </span>
          ))}
        </div>
      </div>
    </Panel>
  );
}
