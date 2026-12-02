import { readFileSync } from 'node:fs';
import os from 'node:os';
import type { ActivitySnapshot, GpuInfo, IntentRequest, IntentResult, ProcessInfo, UnitInfo } from '../../../shared/graph';
import { translate, type TranslationKey } from '../../../shared/i18n';
import { findExecutable, run, useFakes } from '../../env';
import { handle, isNum, on, topic } from '../../hub';
import { launchApp } from '../apps';
import { fromApp, getGraph, intents, isGraphAppActive } from '../graph';
import { getSettings } from '../settings';
import { cpuPercent, describeProcesses, mayEnd, parseFailedUnits, parseNvidiaXml, readProcesses, toProcessInfo, totalTicks } from './procfs';

/**
 * Monitor's data: the processes (/proc), the graphics card and the memory each process holds on
 * it (nvidia-smi), and failed system services (systemctl). The kernel's counters have no change
 * events, so this polls — and only while a Monitor window holds it ('activity:hold'), or for the
 * moment an Iris question needs a reading.
 */

const EMPTY: ActivitySnapshot = { at: 0, processes: [], gpus: [], failedUnits: [], fake: false };
const snapshot = topic<ActivitySnapshot>('activity', EMPTY);

const lang = () => getSettings().language;
const t = (key: string, vars?: Record<string, string | number>) => translate(lang(), key as TranslationKey, vars);

let users: Map<number, string> | null = null;
function userName(uid: number): string {
  if (!users) {
    users = new Map();
    try {
      for (const l of readFileSync('/etc/passwd', 'utf8').split('\n')) {
        const f = l.split(':');
        if (f.length > 2) users.set(Number(f[2]), f[0]!);
      }
    } catch {
      // no passwd file (Windows): numbers will do
    }
  }
  return users.get(uid) ?? String(uid);
}

let previous: { at: number; total: number; ticks: Map<number, number> } | null = null;

// ------------------------------------------------------------------ the readings

async function gpuReading(): Promise<{ gpus: GpuInfo[]; usage: Map<number, number> }> {
  const smi = findExecutable('nvidia-smi');
  if (!smi) return { gpus: [], usage: new Map() };
  const xml = await run('nvidia-smi', ['-q', '-x'], 8000);
  return xml ? parseNvidiaXml(xml) : { gpus: [], usage: new Map() };
}

async function failedUnits(): Promise<UnitInfo[]> {
  if (!findExecutable('systemctl')) return [];
  const out = await run('systemctl', ['--failed', '--no-legend', '--plain', '--no-pager'], 5000);
  return out ? parseFailedUnits(out) : [];
}

/** Made-up numbers for development without a Linux machine; the page says so. */
function fakeReading(): ActivitySnapshot {
  const wave = (Date.now() / 1000) % 60;
  const proc = (pid: number, name: string, cpu: number, mem: number, vram: number | null): ProcessInfo => ({ pid, name, cpu, mem, user: 'lithe', vram, threads: 4 });
  return {
    at: Date.now(),
    fake: true,
    processes: [
      proc(1234, 'lithe-shell', 3 + (wave % 5), 410 * 1024 ** 2, 180 * 1024 ** 2),
      proc(2201, 'firefox-esr', 12 + (wave % 9), 1180 * 1024 ** 2, 920 * 1024 ** 2),
      proc(3302, 'llama-server', 0.4, 5600 * 1024 ** 2, 4900 * 1024 ** 2),
      proc(877, 'Xorg', 1.2, 96 * 1024 ** 2, 64 * 1024 ** 2),
      proc(4410, 'code', 6, 640 * 1024 ** 2, null),
      proc(1, 'systemd', 0, 12 * 1024 ** 2, null),
    ],
    gpus: [{ name: 'NVIDIA GeForce RTX 3060 (fake)', usage: 0.12 + (wave % 20) / 100, vramUsed: 6144 * 1024 ** 2, vramTotal: 12288 * 1024 ** 2, temp: 47 }],
    failedUnits: [],
  };
}

/** One reading. With `settle`, waits a moment so the CPU shares have two samples to compare. */
export async function sample(settle = false): Promise<ActivitySnapshot> {
  if (useFakes) return fakeReading();
  const take = () => ({ at: Date.now(), total: totalTicks(readFileSync('/proc/stat', 'utf8')), procs: readProcesses() });
  let before = previous;
  if (!before || settle) {
    const first = take();
    before = { at: first.at, total: first.total, ticks: new Map(first.procs.map((p) => [p.pid, p.ticks])) };
    if (settle) await new Promise((r) => setTimeout(r, 400));
  }
  const now = take();
  const cores = os.cpus().length || 1;
  const dTotal = now.total - before.total;
  const [gpu, failed] = await Promise.all([gpuReading(), failedUnits()]);
  const processes = now.procs.map((p) =>
    toProcessInfo(p, cpuPercent(p.ticks - (before!.ticks.get(p.pid) ?? p.ticks), dTotal, cores), userName(p.uid), gpu.gpus.length ? (gpu.usage.get(p.pid) ?? null) : null)
  );
  previous = { at: now.at, total: now.total, ticks: new Map(now.procs.map((p) => [p.pid, p.ticks])) };
  return { at: now.at, processes, gpus: gpu.gpus, failedUnits: failed, fake: false };
}

// ------------------------------------------------------------------ holding

const holders = new Set<number>();
let timer: NodeJS.Timeout | null = null;
let sampling = false;

async function tick(): Promise<void> {
  if (sampling) return;
  sampling = true;
  try {
    snapshot.set(await sample());
  } catch (e) {
    console.error('[activity] cannot read:', (e as Error).message);
  } finally {
    sampling = false;
  }
}

function reconcile(): void {
  if (holders.size && !timer) {
    void tick();
    timer = setInterval(() => void tick(), 2000);
  } else if (!holders.size && timer) {
    clearInterval(timer);
    timer = null;
    previous = null;
  }
}

// ------------------------------------------------------------------ intents

const MIB = 1024 ** 2;
const mb = (b: number) => `${Math.round(b / MIB)} MB`;

async function intent(req: IntentRequest): Promise<IntentResult> {
  switch (req.verb) {
    case 'open': {
      const r = await launchApp('lithe:monitor', []);
      return r.ok ? { ok: true, reply: t('monitor.intent.opened') } : { ok: false, reply: t('monitor.intent.failed') };
    }
    case 'search': {
      const s = await sample(true);
      const lines = describeProcesses(s, req.target ?? '', 10);
      return lines.length ? { ok: true, reply: t('monitor.intent.found', { count: lines.length }), output: lines.join('\n') } : { ok: true, reply: t('monitor.intent.none') };
    }
    case 'summarize': {
      const s = await sample(true);
      const used = os.totalmem() - os.freemem();
      const lines = [
        t('monitor.intent.memory', { used: mb(useFakes ? 7200 * MIB : used), total: mb(useFakes ? 16384 * MIB : os.totalmem()) }),
        ...s.gpus.map((g) => t('monitor.intent.gpu', { name: g.name, used: mb(g.vramUsed), total: mb(g.vramTotal), load: g.usage === null ? '?' : Math.round(g.usage * 100) })),
        s.gpus.length ? t('monitor.intent.topVram') : '',
        ...(s.gpus.length ? describeProcesses(s, 'vram', 5) : []),
        t('monitor.intent.topCpu'),
        ...describeProcesses(s, '', 5),
        s.failedUnits.length ? t('monitor.intent.failedUnits', { names: s.failedUnits.map((u) => u.name).join(', ') }) : '',
      ].filter(Boolean);
      if (isGraphAppActive('monitor')) {
        // a small record of the moment: "what was running when it got slow?"
        getGraph().upsert({
          id: `snapshot-${new Date(s.at).toISOString().slice(0, 13)}`,
          app: 'monitor',
          kind: 'TelemetrySnapshot',
          title: new Date(s.at).toISOString(),
          body: lines.join('\n'),
          updated: s.at,
        });
        pruneSnapshots();
      }
      return { ok: true, reply: t('monitor.intent.summary'), output: lines.join('\n') };
    }
    case 'create':
      return { ok: false, reply: t('monitor.intent.failed') };
  }
}

/** Keeps the newest 48 hourly snapshots in the index. */
function pruneSnapshots(): void {
  const g = getGraph();
  for (const old of g.list('monitor', 'TelemetrySnapshot', 500).slice(48)) g.remove('monitor', 'TelemetrySnapshot', old.id);
}

// ------------------------------------------------------------------ quitting a process

export function startActivity(): void {
  handle('activity:snapshot', (e) => (fromApp(e, 'monitor') ? sample(true) : EMPTY));
  on('activity:hold', (e, hold) => {
    if (!fromApp(e, 'monitor')) return;
    const id = e.sender.id;
    if (hold === true) {
      if (!holders.has(id)) e.sender.once('destroyed', () => {
        holders.delete(id);
        reconcile();
      });
      holders.add(id);
    } else holders.delete(id);
    reconcile();
  });
  handle('activity:end', (e, pid, force) => {
    if (!fromApp(e, 'monitor') || !isNum(pid)) return false;
    if (useFakes) return true;
    const uid = process.getuid?.() ?? -1;
    if (!mayEnd(pid, uid, readProcesses())) return false;
    try {
      process.kill(pid, force === true ? 'SIGKILL' : 'SIGTERM');
      return true;
    } catch {
      return false;
    }
  });
}

export function activateMonitor(): void {
  intents.register('monitor', { open: intent, search: intent, summarize: intent });
}
