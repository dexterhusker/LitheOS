import type { TaskItem, TaskView } from './graph';

/**
 * Tasks: the rules for dates and smart views, shared by the app's page, its service and the
 * tests. A due date is "YYYY-MM-DD" (the whole day) or "YYYY-MM-DDTHH:MM" (a reminder at that
 * time), both in the computer's local time. No Node or DOM here.
 */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/;

export interface Due {
  /** "YYYY-MM-DD". */
  day: string;
  /** "HH:MM" or null (the whole day). */
  time: string | null;
}

/** A valid due text, or null (also for impossible dates such as 2026-02-31). */
export function parseDue(text: string | null | undefined): Due | null {
  const m = typeof text === 'string' ? DATE_RE.exec(text.trim()) : null;
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  if (m[4] !== undefined && (Number(m[4]) > 23 || Number(m[5]) > 59)) return null;
  return { day: `${m[1]}-${m[2]}-${m[3]}`, time: m[4] !== undefined ? `${m[4]}:${m[5]}` : null };
}

export const normalizeDue = (text: string | null | undefined): string | null => {
  const d = parseDue(text);
  return d ? (d.time ? `${d.day}T${d.time}` : d.day) : null;
};

const pad = (n: number) => String(n).padStart(2, '0');
export const dayOf = (date: Date): string => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** When a task is due as a Date: the given time, or the end of the day for a whole-day task. */
export function dueDate(due: string | null): Date | null {
  const d = parseDue(due);
  if (!d) return null;
  const [y, mo, day] = d.day.split('-').map(Number) as [number, number, number];
  if (!d.time) return new Date(y, mo - 1, day, 23, 59, 59);
  const [h, mi] = d.time.split(':').map(Number) as [number, number];
  return new Date(y, mo - 1, day, h, mi);
}

/** Overdue: its day is before today (a task due today is not overdue until the day is over). */
export const isOverdue = (t: Pick<TaskItem, 'due' | 'done'>, now: Date): boolean => {
  const d = parseDue(t.due);
  return !t.done && !!d && d.day < dayOf(now);
};

/**
 * The smart views. Today: due today or earlier, not done. Scheduled: has a due date, not done.
 * Flagged: flagged, not done. All: not done. Done: done.
 */
export function inView(t: TaskItem, view: TaskView, now: Date): boolean {
  const d = parseDue(t.due);
  switch (view) {
    case 'today':
      return !t.done && !!d && d.day <= dayOf(now);
    case 'scheduled':
      return !t.done && !!d;
    case 'flagged':
      return !t.done && t.flagged;
    case 'all':
      return !t.done;
    case 'done':
      return t.done;
  }
}

/** Soonest due first, tasks with no date last, newest first among those. Done: latest finished first. */
export function sortTasks(list: TaskItem[], view: TaskView): TaskItem[] {
  const key = (t: TaskItem) => dueDate(t.due)?.getTime() ?? Infinity;
  return [...list].sort((a, b) => (view === 'done' ? b.doneAt - a.doneAt : key(a) - key(b) || b.created - a.created));
}

export function counts(list: TaskItem[], now: Date): Record<TaskView, number> {
  const out: Record<TaskView, number> = { today: 0, scheduled: 0, flagged: 0, all: 0, done: 0 };
  for (const t of list) for (const v of Object.keys(out) as TaskView[]) if (inView(t, v, now)) out[v]++;
  return out;
}

/** Checklist items in Markdown ("- [ ] call Anna", "* [ ] pay rent") and "TODO: ..." lines: the tasks a note holds. */
export function extractTaskTitles(markdown: string): string[] {
  const out: string[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const box = /^\s*[-*+]\s+\[ \]\s+(.+?)\s*$/.exec(line);
    const todo = /^\s*(?:TODO|TO-DO|Pendiente|Pendent)\s*:\s*(.+?)\s*$/i.exec(line);
    const title = (box?.[1] ?? todo?.[1] ?? '').slice(0, 300);
    if (title && !out.includes(title)) out.push(title);
  }
  return out;
}
