import { useEffect, useMemo, useRef, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t, tn } from '@shared/i18n';
import type { TaskItem, TaskView } from '@shared/graph';
import { counts, dayOf, inView, isOverdue, parseDue, sortTasks } from '@shared/tasks';
import { AppFrame } from '@shared/ui/AppFrame';
import { Button } from '@shared/ui/Button';
import { CheckIcon, ClockIcon, PlusIcon, StarIcon, TrashIcon } from '@shared/ui/icons';
import { Toggle } from '@shared/ui/Toggle';
import { TextField } from '@shared/ui/TextField';
import type { TranslationKey } from '@shared/i18n';

const lithe = window.lithe;
const NO_TASKS: TaskItem[] = [];
const VIEWS: { id: TaskView; label: TranslationKey }[] = [
  { id: 'today', label: 'tasks.today' },
  { id: 'scheduled', label: 'tasks.scheduled' },
  { id: 'flagged', label: 'tasks.flagged' },
  { id: 'all', label: 'tasks.all' },
  { id: 'done', label: 'tasks.done' },
];

/** "Today", "Tomorrow", a weekday or a short date; with the time when it has one. */
function dueLabel(due: string | null, now: Date): string {
  const d = parseDue(due);
  if (!d) return '';
  const day = new Date(`${d.day}T00:00`);
  const diff = Math.round((day.getTime() - new Date(`${dayOf(now)}T00:00`).getTime()) / 86_400_000);
  const base = diff === 0 ? t('tasks.todayLabel') : diff === 1 ? t('tasks.tomorrow') : diff === -1 ? t('tasks.yesterday') : day.toLocaleDateString(undefined, { weekday: diff > 0 && diff < 7 ? 'long' : undefined, day: 'numeric', month: 'short' });
  return d.time ? `${base}, ${d.time}` : base;
}

/**
 * Tasks: lists and reminders with smart views. Every change goes through the system service,
 * which also writes it to the Personal Graph (so "what's due today?" is something Iris can
 * answer) and arms the next reminder.
 */
export function TasksApp() {
  const tasks = useTopic(lithe?.tasks, NO_TASKS);
  const [view, setView] = useState<TaskView>('today');
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const add = useRef<HTMLInputElement>(null);
  const [now, setNow] = useState(() => new Date());
  // the views depend on the date: look again at midnight and when the window is shown again
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = setInterval(tick, 60_000);
    window.addEventListener('focus', tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', tick);
    };
  }, []);

  const n = useMemo(() => counts(tasks, now), [tasks, now]);
  const list = useMemo(() => sortTasks(tasks.filter((x) => inView(x, view, now)), view), [tasks, view, now]);
  const current = tasks.find((x) => x.id === selected) ?? null;

  useEffect(() => {
    lithe?.graph.report({ item: current?.id ?? null, selection: current?.title ?? null });
  }, [current]);

  const create = async () => {
    const title = draft.trim();
    if (!title || !lithe) return;
    // a new task in "Today" is due today; in "Flagged" it is flagged
    const task = await lithe.tasks.add(title, { due: view === 'today' ? dayOf(new Date()) : null, flagged: view === 'flagged' });
    setDraft('');
    if (task) setSelected(task.id);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'n') {
        e.preventDefault();
        add.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const patch = (id: string, p: Parameters<NonNullable<typeof lithe>['tasks']['update']>[1]) => void lithe?.tasks.update(id, p);

  return (
    <AppFrame title={t('app.tasks')}>
      <div className="flex h-full min-h-0">
        <nav aria-label={t('app.tasks')} className="flex w-[200px] shrink-0 flex-col gap-0.5 border-r border-line bg-surface-solid p-2">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => setView(v.id)}
              aria-current={view === v.id}
              className={`flex items-center gap-2 rounded-md px-3 py-1.5 text-left text-[13px] ${view === v.id ? 'bg-selection font-medium' : 'hover:bg-hover'}`}
            >
              <span className="flex-1">{t(v.label)}</span>
              {v.id !== 'done' && n[v.id] > 0 && <span className="rounded-full bg-control px-1.5 text-[11px] text-muted">{n[v.id]}</span>}
            </button>
          ))}
          <span className="flex-1" />
          {n.done > 0 && (
            <Button variant="plain" onClick={() => void lithe?.tasks.clearDone()}>
              {t('tasks.clearDone')}
            </Button>
          )}
        </nav>

        <section className="flex min-w-0 flex-1 flex-col">
          <div className="border-b border-line p-3">
            <TextField
              ref={add}
              value={draft}
              maxLength={300}
              placeholder={t('tasks.add')}
              aria-label={t('tasks.add')}
              leading={<PlusIcon size={15} />}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && void create()}
            />
          </div>
          <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-2" aria-label={t(VIEWS.find((v) => v.id === view)!.label)}>
            {list.length === 0 && <li className="px-3 py-10 text-center text-[13px] text-muted">{t(`tasks.empty.${view}` as TranslationKey)}</li>}
            {list.map((task) => {
              const late = isOverdue(task, now);
              return (
                <li key={task.id}>
                  <div className={`flex items-center gap-3 rounded-md px-3 py-2 ${task.id === selected ? 'bg-selection' : 'hover:bg-hover'}`} onClick={() => setSelected(task.id)}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={task.done}
                      aria-label={task.title}
                      onClick={(e) => {
                        e.stopPropagation();
                        patch(task.id, { done: !task.done });
                      }}
                      className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border ${task.done ? 'border-accent bg-accent text-on-accent' : 'border-line-strong'}`}
                    >
                      {task.done && <CheckIcon size={11} />}
                    </button>
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-[13.5px] ${task.done ? 'text-muted line-through' : ''}`}>{task.title}</span>
                      {task.due && (
                        <span className={`flex items-center gap-1 text-[11.5px] ${late ? 'text-danger' : 'text-muted'}`}>
                          <ClockIcon size={11} />
                          {dueLabel(task.due, now)}
                        </span>
                      )}
                    </span>
                    {task.flagged && <StarIcon size={14} className="shrink-0 text-warning" aria-label={t('tasks.flagged')} />}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        {current && (
          <aside className="flex w-[280px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-line bg-surface-solid p-4" aria-label={t('tasks.details')}>
            <label className="flex flex-col gap-1 text-[12px] text-muted">
              {t('tasks.title')}
              <TextField key={`${current.id}-t`} defaultValue={current.title} maxLength={300} onBlur={(e) => e.target.value.trim() && e.target.value !== current.title && patch(current.id, { title: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-muted">
              {t('tasks.notes')}
              <textarea
                key={`${current.id}-n`}
                defaultValue={current.notes}
                rows={4}
                maxLength={4000}
                className="resize-none rounded-[7px] border border-line-strong bg-field p-2 text-[13px] text-text outline-none focus:outline focus:outline-2 focus:outline-[var(--lithe-focus-ring)]"
                onBlur={(e) => e.target.value !== current.notes && patch(current.id, { notes: e.target.value })}
              />
            </label>
            <div className="flex gap-2">
              <label className="flex min-w-0 flex-1 flex-col gap-1 text-[12px] text-muted">
                {t('tasks.due')}
                <input
                  type="date"
                  key={`${current.id}-d-${current.due ?? ''}`}
                  defaultValue={parseDue(current.due)?.day ?? ''}
                  className="h-8 rounded-[7px] border border-line-strong bg-field px-2 text-[13px] text-text"
                  onChange={(e) => patch(current.id, { due: e.target.value ? `${e.target.value}${parseDue(current.due)?.time ? `T${parseDue(current.due)!.time}` : ''}` : null })}
                />
              </label>
              <label className="flex w-[100px] flex-col gap-1 text-[12px] text-muted">
                {t('tasks.time')}
                <input
                  type="time"
                  key={`${current.id}-h-${current.due ?? ''}`}
                  defaultValue={parseDue(current.due)?.time ?? ''}
                  disabled={!parseDue(current.due)}
                  className="h-8 rounded-[7px] border border-line-strong bg-field px-2 text-[13px] text-text disabled:opacity-40"
                  onChange={(e) => {
                    const day = parseDue(current.due)?.day;
                    if (day) patch(current.id, { due: e.target.value ? `${day}T${e.target.value}` : day });
                  }}
                />
              </label>
            </div>
            <div className="flex items-center justify-between text-[13px]">
              <span>{t('tasks.flag')}</span>
              <Toggle checked={current.flagged} label={t('tasks.flag')} onChange={(v) => patch(current.id, { flagged: v })} />
            </div>
            {current.fromNote && <p className="m-0 break-all text-[11.5px] text-muted">{t('tasks.fromNote', { name: current.fromNote.split('/').pop() ?? '' })}</p>}
            <span className="flex-1" />
            <Button
              variant="danger"
              onClick={() => {
                void lithe?.tasks.remove(current.id);
                setSelected(null);
              }}
            >
              <TrashIcon size={14} />
              {t('tasks.delete')}
            </Button>
            <p className="m-0 text-[11px] text-muted">{tn('tasks.open', n.all, { count: n.all })}</p>
          </aside>
        )}
      </div>
    </AppFrame>
  );
}
