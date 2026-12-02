import { readFileSync, readdirSync } from 'node:fs';
import type { ActivitySnapshot, GpuInfo, ProcessInfo, UnitInfo } from '../../../shared/graph';

/**
 * What Monitor shows, read from /proc, `nvidia-smi` and `systemctl`: parsers for their text,
 * kept apart from anything that runs a command so the tests can feed them real output.
 */

const read = (file: string): string => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

export interface ProcRaw {
  pid: number;
  ppid: number;
  name: string;
  /** utime + stime, in clock ticks. */
  ticks: number;
  rss: number;
  uid: number;
  threads: number;
}

/** One /proc/<pid>/stat line: the name sits in parentheses and may hold spaces and parentheses itself. */
export function parseStat(text: string): { name: string; ppid: number; ticks: number; threads: number } | null {
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open < 0 || close < open) return null;
  const f = text.slice(close + 2).split(' ');
  // fields after the name: state(0) ppid(1) ... utime(11) stime(12) ... num_threads(17)
  const ppid = Number(f[1]);
  const ticks = Number(f[11]) + Number(f[12]);
  const threads = Number(f[17]);
  if (![ppid, ticks, threads].every(Number.isFinite)) return null;
  return { name: text.slice(open + 1, close), ppid, ticks, threads };
}

export function parseStatus(text: string): { rss: number; uid: number } {
  const kb = /^VmRSS:\s+(\d+)\s+kB/m.exec(text);
  const uid = /^Uid:\s+(\d+)/m.exec(text);
  return { rss: kb ? Number(kb[1]) * 1024 : 0, uid: uid ? Number(uid[1]) : -1 };
}

export function readProcesses(): ProcRaw[] {
  const out: ProcRaw[] = [];
  let pids: string[];
  try {
    pids = readdirSync('/proc').filter((n) => /^\d+$/.test(n));
  } catch {
    return out;
  }
  for (const p of pids) {
    const stat = parseStat(read(`/proc/${p}/stat`));
    if (!stat) continue;
    const status = parseStatus(read(`/proc/${p}/status`));
    out.push({ pid: Number(p), ppid: stat.ppid, name: stat.name, ticks: stat.ticks, rss: status.rss, uid: status.uid, threads: stat.threads });
  }
  return out;
}

/** The sum of the CPU's time counters, in ticks (every line "cpu  user nice system ..."). */
export function totalTicks(procStat: string): number {
  const line = procStat.split('\n').find((l) => l.startsWith('cpu '));
  return line ? line.trim().split(/\s+/).slice(1).reduce((a, b) => a + Number(b), 0) : 0;
}

/** CPU share in percent of one core, from two samples of a process's ticks and of the whole machine's. */
export function cpuPercent(dTicks: number, dTotal: number, cores: number): number {
  if (dTotal <= 0 || dTicks <= 0) return 0;
  return Math.round(((dTicks / dTotal) * cores * 100) * 10) / 10;
}

// ------------------------------------------------------------------ NVIDIA

const num = (v: string | undefined): number | null => {
  const m = /-?\d+(\.\d+)?/.exec(v ?? '');
  return m ? Number(m[0]) : null;
};
const MIB = 1024 * 1024;

const tag = (xml: string, name: string): string | undefined => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1]?.trim();

/**
 * `nvidia-smi -q -x`: each card with its memory, load and temperature, and the processes that
 * hold memory on it (graphics and compute). Memory is reported in MiB ("123 MiB", or "N/A").
 */
export function parseNvidiaXml(xml: string): { gpus: GpuInfo[]; usage: Map<number, number> } {
  const gpus: GpuInfo[] = [];
  const usage = new Map<number, number>();
  for (const block of xml.match(/<gpu\b[\s\S]*?<\/gpu>/g) ?? []) {
    const fb = /<fb_memory_usage>([\s\S]*?)<\/fb_memory_usage>/.exec(block)?.[1] ?? '';
    const util = num(tag(/<utilization>([\s\S]*?)<\/utilization>/.exec(block)?.[1] ?? '', 'gpu_util'));
    gpus.push({
      name: tag(block, 'product_name') ?? 'NVIDIA GPU',
      usage: util === null ? null : util / 100,
      vramUsed: (num(tag(fb, 'used')) ?? 0) * MIB,
      vramTotal: (num(tag(fb, 'total')) ?? 0) * MIB,
      temp: num(tag(/<temperature>([\s\S]*?)<\/temperature>/.exec(block)?.[1] ?? '', 'gpu_temp')),
    });
    for (const proc of block.match(/<process_info>[\s\S]*?<\/process_info>/g) ?? []) {
      const pid = num(tag(proc, 'pid'));
      const mem = num(tag(proc, 'used_memory'));
      if (pid !== null && mem !== null) usage.set(pid, (usage.get(pid) ?? 0) + mem * MIB);
    }
  }
  return { gpus, usage };
}

// ------------------------------------------------------------------ systemd

/** `systemctl --failed --no-legend --plain --no-pager`: "unit load active sub description...". */
export function parseFailedUnits(text: string): UnitInfo[] {
  return text
    .split('\n')
    .map((l) => l.replace(/^[●*\s]+/, '').trim())
    .filter(Boolean)
    .flatMap((l): UnitInfo[] => {
      const m = /^(\S+)\s+\S+\s+(\S+)\s+(\S+)\s*(.*)$/.exec(l);
      return m ? [{ name: m[1]!, active: m[2]!, sub: m[3]!, description: m[4]! }] : [];
    });
}

export const toProcessInfo = (p: ProcRaw, cpu: number, user: string, vram: number | null): ProcessInfo => ({ pid: p.pid, name: p.name, cpu, mem: p.rss, user, vram, threads: p.threads });

const mb = (b: number) => `${Math.round(b / 1024 ** 2)} MB`;

export function describeProcesses(s: ActivitySnapshot, query = '', limit = 8): string[] {
  const q = query.trim().toLowerCase();
  const byVram = /vram|video|gpu|graphics|gr[aà]fic|v[ií]deo/.test(q);
  const byMem = /ram|mem|mem[oò]ria/.test(q);
  let list = s.processes;
  if (q && !byVram && !byMem && !/cpu|process|proc[eè]s|proceso/.test(q)) list = list.filter((p) => p.name.toLowerCase().includes(q) || String(p.pid) === q);
  const sorted = [...list].sort((a, b) => (byVram ? (b.vram ?? 0) - (a.vram ?? 0) : byMem ? b.mem - a.mem : b.cpu - a.cpu || b.mem - a.mem));
  return sorted.slice(0, limit).map((p) => `- ${p.name} (pid ${p.pid}) CPU ${p.cpu.toFixed(1)}% · RAM ${mb(p.mem)}${p.vram !== null ? ` · VRAM ${mb(p.vram)}` : ''}`);
}


/** A process this user may end from Monitor: theirs, and never LitheOS itself or what it started. */
export function mayEnd(pid: number, uid: number, procs: { pid: number; ppid: number; uid: number }[], self = process.pid): boolean {
  if (!Number.isInteger(pid) || pid <= 1 || pid === self) return false;
  const p = procs.find((x) => x.pid === pid);
  if (!p || p.uid !== uid) return false;
  // LitheOS's own windows, GPU and utility processes are its children, at any depth
  for (let cur: typeof p | undefined = p, hops = 0; cur && hops < 64; hops++) {
    if (cur.pid === self || cur.ppid === self) return false;
    cur = procs.find((x) => x.pid === cur!.ppid);
  }
  return true;
}

