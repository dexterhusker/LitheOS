import type { Settings } from '../settingsSchema';

/**
 * Dates as Settings → Time → Region & formats says (the clock's 12/24 h is read where the
 * time is shown). Used by Files, the calendar and Settings.
 */
export function formatDate(d: Date, format: Settings['time']['dateFormat']): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = String(d.getFullYear());
  return format === 'mdy' ? `${mm}/${dd}/${yyyy}` : format === 'ymd' ? `${yyyy}-${mm}-${dd}` : `${dd}/${mm}/${yyyy}`;
}

/** Date and time together ("30/11/2026 14:05"). */
export function formatDateTime(d: Date, s: Pick<Settings['time'], 'clock24' | 'dateFormat'>, lang: string): string {
  return `${formatDate(d, s.dateFormat)} ${d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit', hour12: !s.clock24 })}`;
}
