import { useEffect, useMemo, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t, tn } from '@shared/i18n';
import type { ActivitySnapshot, GpuInfo, ProcessInfo } from '@shared/graph';
import type { MonitorSample } from '@shared/ipc';
import { AppFrame } from '@shared/ui/AppFrame';
import { Button } from '@shared/ui/Button';
import { bytes as formatBytes } from '@shared/ui/bytes';
import { Segmented } from '@shared/ui/Segmented';
import { TextField } from '@shared/ui/TextField';
import { SearchIcon } from '@shared/ui/icons';

const lithe = window.lithe;
const NO_ACTIVITY: ActivitySnapshot = { at: 0, processes: [], gpus: [], failedUnits: [], fake: false };
const NO_SAMPLE = null as unknown as MonitorSample;
const HISTORY = 60;

type Tab = 'processes' | 'performance' | 'graphics' | 'services';
type SortKey = 'cpu' | 'mem' | 'vram' | 'name' | 'pid';

/** A small line of recent values, 0-1, drawn in the current text colour. */
function Spark({ values, className = '' }: { values: number[]; className?: string }) {
  const w = 240;
  const h = 48;
  const pts = values.map((v, i) => `${(i / (HISTORY - 1)) * w},${h - Math.min(1, Math.max(0, v)) * (h - 4) - 2}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={`h-12 w-full ${className}`} preserveAspectRatio="none" role="img" aria-hidden>
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Meter({ value, label, detail }: { value: number; label: string; detail: string }) {
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between text-[12px]">
        <span className="font-medium">{label}</span>
        <span className="text-muted">{detail}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-control" role="meter" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full rounded-full ${pct > 90 ? 'bg-danger' : pct > 75 ? 'bg-warning' : 'bg-accent'}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function GpuCard({ gpu, users }: { gpu: GpuInfo; users: ProcessInfo[] }) {
  return (
    <div className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface-solid p-4">
      <h3 className="m-0 text-[14px] font-semibold">{gpu.name}</h3>
      <Meter value={gpu.vramTotal ? gpu.vramUsed / gpu.vramTotal : 0} label={t('monitor.vram')} detail={`${formatBytes(gpu.vramUsed)} / ${formatBytes(gpu.vramTotal)}`} />
      {gpu.usage !== null && <Meter value={gpu.usage} label={t('monitor.gpuLoad')} detail={`${Math.round(gpu.usage * 100)}%`} />}
      {gpu.temp !== null && <p className="m-0 text-[12px] text-muted">{t('monitor.temp', { value: Math.round(gpu.temp) })}</p>}
      <div>
        <h4 className="m-0 mb-1 text-[12px] font-medium text-muted">{t('monitor.vramByApp')}</h4>
        {users.length === 0 ? (
          <p className="m-0 text-[12px] text-muted">{t('monitor.vramNone')}</p>
        ) : (
          <ul className="m-0 list-none p-0">
            {users.map((p) => (
              <li key={p.pid} className="flex items-center gap-2 py-0.5 text-[12.5px]">
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                <span className="text-muted">pid {p.pid}</span>
                <span className="w-[80px] text-right tabular-nums">{formatBytes(p.vram ?? 0)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * Monitor: an Activity Monitor for LitheOS. Processes with their CPU, memory and graphics
 * memory, the machine's load, the graphics card and failed services. It reads /proc,
 * nvidia-smi and systemd while the window is open, and nothing when it is closed.
 */
export function MonitorApp() {
  const activity = useTopic(lithe?.activity, NO_ACTIVITY);
  const sample = useTopic<MonitorSample | null>(lithe?.monitor, NO_SAMPLE);
  const [tab, setTab] = useState<Tab>('processes');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'cpu', desc: true });
  const [selected, setSelected] = useState<number | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>(() => Array(HISTORY).fill(0));
  const [memHistory, setMemHistory] = useState<number[]>(() => Array(HISTORY).fill(0));
  const [note, setNote] = useState<string | null>(null);

  // sample only while this window shows the numbers
  useEffect(() => {
    lithe?.activity.hold(true);
    lithe?.monitor.hold(true);
    return () => {
      lithe?.activity.hold(false);
      lithe?.monitor.hold(false);
    };
  }, []);

  useEffect(() => {
    if (!sample?.memTotal) return;
    setCpuHistory((h) => [...h.slice(1), sample.cpu]);
    setMemHistory((h) => [...h.slice(1), sample.memUsed / sample.memTotal]);
  }, [sample]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = activity.processes.filter((p) => !q || p.name.toLowerCase().includes(q) || String(p.pid) === q || p.user.toLowerCase().includes(q));
    const dir = sort.desc ? -1 : 1;
    const value = (p: ProcessInfo) => (sort.key === 'name' ? p.name.toLowerCase() : sort.key === 'vram' ? (p.vram ?? -1) : p[sort.key]);
    return [...list].sort((a, b) => {
      const x = value(a);
      const y = value(b);
      return (x < y ? -1 : x > y ? 1 : 0) * dir || a.pid - b.pid;
    });
  }, [activity.processes, query, sort]);

  const hasVram = activity.gpus.length > 0;
  const chosen = activity.processes.find((p) => p.pid === selected) ?? null;
  const head = (key: SortKey, label: string, align = 'text-right') => (
    <th scope="col" className={`sticky top-0 bg-surface-solid px-3 py-1.5 font-medium ${align}`} aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button type="button" className="hover:text-text" onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== 'name' }))}>
        {label}
        {sort.key === key ? (sort.desc ? ' ↓' : ' ↑') : ''}
      </button>
    </th>
  );

  const end = async (force: boolean) => {
    if (!chosen || !lithe) return;
    const choice = await lithe.shell.choose({
      kind: 'choice',
      title: t(force ? 'monitor.kill.title' : 'monitor.quit.title', { name: chosen.name }),
      message: t(force ? 'monitor.kill.message' : 'monitor.quit.message'),
      buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'end', label: t(force ? 'monitor.kill' : 'monitor.quit'), danger: true }],
    });
    if (choice !== 'end') return;
    const ok = await lithe.activity.end(chosen.pid, force);
    setNote(ok ? null : t('monitor.endFailed', { name: chosen.name }));
  };

  return (
    <AppFrame
      title={t('app.monitor')}
      right={
        <Segmented<Tab>
          label={t('app.monitor')}
          value={tab}
          onChange={setTab}
          options={[
            { value: 'processes', label: t('monitor.processes') },
            { value: 'performance', label: t('monitor.performance') },
            { value: 'graphics', label: t('monitor.graphics') },
            { value: 'services', label: t('monitor.services') },
          ]}
        />
      }
    >
      <div className="flex h-full min-h-0 flex-col">
        {activity.fake && <p className="m-0 border-b border-line bg-control px-4 py-1.5 text-[12px] text-muted">{t('monitor.fake')}</p>}

        {tab === 'processes' && (
          <>
            <div className="flex items-center gap-2 border-b border-line p-2">
              <TextField className="w-[260px]" value={query} placeholder={t('monitor.search')} aria-label={t('monitor.search')} leading={<SearchIcon size={15} />} onChange={(e) => setQuery(e.target.value)} />
              <span className="flex-1" />
              {note && <span className="text-[12px] text-danger">{note}</span>}
              <Button disabled={!chosen} onClick={() => void end(false)}>
                {t('monitor.quit')}
              </Button>
              <Button variant="danger" disabled={!chosen} onClick={() => void end(true)}>
                {t('monitor.kill')}
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              <table className="w-full border-collapse text-[12.5px] tabular-nums">
                <thead className="text-muted">
                  <tr>
                    {head('name', t('monitor.col.name'), 'text-left')}
                    {head('pid', 'PID')}
                    {head('cpu', t('monitor.col.cpu'))}
                    {head('mem', t('monitor.col.mem'))}
                    {hasVram && head('vram', t('monitor.col.vram'))}
                    <th scope="col" className="sticky top-0 bg-surface-solid px-3 py-1.5 text-left font-medium">
                      {t('monitor.col.user')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.pid} onClick={() => setSelected(p.pid)} className={`cursor-default ${p.pid === selected ? 'bg-selection' : 'hover:bg-hover'}`}>
                      <td className="max-w-[260px] truncate px-3 py-1">{p.name}</td>
                      <td className="px-3 py-1 text-right text-muted">{p.pid}</td>
                      <td className="px-3 py-1 text-right">{p.cpu.toFixed(1)}%</td>
                      <td className="px-3 py-1 text-right">{formatBytes(p.mem)}</td>
                      {hasVram && <td className="px-3 py-1 text-right">{p.vram === null ? '—' : formatBytes(p.vram)}</td>}
                      <td className="px-3 py-1 text-muted">{p.user}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length === 0 && <p className="px-4 py-8 text-center text-[13px] text-muted">{activity.at ? t('monitor.noMatch') : t('monitor.loading')}</p>}
            </div>
            <footer className="border-t border-line px-4 py-1.5 text-[12px] text-muted">{tn('monitor.count', rows.length, { count: rows.length })}</footer>
          </>
        )}

        {tab === 'performance' && (
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 md:grid-cols-2">
            <section className="flex flex-col gap-2 rounded-[10px] border border-line bg-surface-solid p-4">
              <Meter value={sample?.cpu ?? 0} label={t('monitor.cpu')} detail={`${Math.round((sample?.cpu ?? 0) * 100)}%`} />
              <Spark values={cpuHistory} className="text-accent" />
              <div className="grid grid-cols-4 gap-1.5">
                {(sample?.cores ?? []).map((c, i) => (
                  <div key={i} className="h-6 overflow-hidden rounded-sm bg-control" data-tip={`${t('monitor.core', { n: i + 1 })}: ${Math.round(c * 100)}%`}>
                    <div className="h-full bg-accent" style={{ width: `${Math.round(c * 100)}%` }} />
                  </div>
                ))}
              </div>
            </section>
            <section className="flex flex-col gap-2 rounded-[10px] border border-line bg-surface-solid p-4">
              <Meter value={sample?.memTotal ? sample.memUsed / sample.memTotal : 0} label={t('monitor.memory')} detail={`${formatBytes(sample?.memUsed ?? 0)} / ${formatBytes(sample?.memTotal ?? 0)}`} />
              <Spark values={memHistory} className="text-accent" />
              {!!sample?.swapTotal && <Meter value={sample.swapUsed / sample.swapTotal} label={t('monitor.swap')} detail={`${formatBytes(sample.swapUsed)} / ${formatBytes(sample.swapTotal)}`} />}
            </section>
            <section className="flex flex-col gap-1 rounded-[10px] border border-line bg-surface-solid p-4 text-[13px] md:col-span-2">
              <div className="flex justify-between"><span className="text-muted">{t('monitor.network')}</span><span className="tabular-nums">↓ {formatBytes(sample?.rx ?? 0)}/s · ↑ {formatBytes(sample?.tx ?? 0)}/s</span></div>
              <div className="flex justify-between"><span className="text-muted">{t('monitor.disk')}</span><span className="tabular-nums">{t('monitor.read')} {formatBytes(sample?.read ?? 0)}/s · {t('monitor.write')} {formatBytes(sample?.write ?? 0)}/s</span></div>
            </section>
          </div>
        )}

        {tab === 'graphics' && (
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
            {activity.gpus.length === 0 && <p className="m-0 text-[13px] text-muted">{t('monitor.noGpu')}</p>}
            {activity.gpus.map((g, i) => (
              <GpuCard key={i} gpu={g} users={activity.processes.filter((p) => (p.vram ?? 0) > 0).sort((a, b) => (b.vram ?? 0) - (a.vram ?? 0)).slice(0, 8)} />
            ))}
          </div>
        )}

        {tab === 'services' && (
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {activity.failedUnits.length === 0 ? (
              <p className="m-0 text-[13px] text-success">{t('monitor.servicesOk')}</p>
            ) : (
              <ul className="m-0 list-none rounded-[10px] border border-line bg-surface-solid p-0">
                {activity.failedUnits.map((u) => (
                  <li key={u.name} className="flex flex-col gap-0.5 border-b border-line px-4 py-2 last:border-b-0">
                    <span className="text-[13px] font-medium text-danger">{u.name}</span>
                    <span className="text-[12px] text-muted">{u.description || `${u.active} (${u.sub})`}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </AppFrame>
  );
}
