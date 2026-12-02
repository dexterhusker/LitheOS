import { readFileSync } from 'node:fs';
import type { MonitorSample } from '../../../shared/ipc';
import { useFakes } from '../../env';
import { on, topic } from '../../hub';
import { getSettings, onSettingsChange } from '../settings';

/**
 * How busy the computer is: processor (each core), memory and compressed swap (zram), disk
 * and network throughput. For the top bar (network speed, CPU/RAM) and Settings → Diagnostics.
 *
 * Sampled from /proc and /sys once a second (two in the top bar) — the kernel's counters
 * have no change events, so this is the one place that polls — and only while something shows
 * the numbers: the top bar with those options on, or a page that holds it ('monitor:hold').
 */

const EMPTY: MonitorSample = {
  cpu: 0,
  cores: [],
  memTotal: 0,
  memUsed: 0,
  swapTotal: 0,
  swapUsed: 0,
  zram: null,
  rx: 0,
  tx: 0,
  read: 0,
  write: 0,
  uptime: 0,
};
const sample = topic<MonitorSample>('monitor', EMPTY);

const read = (f: string) => {
  try {
    return readFileSync(f, 'utf8');
  } catch {
    return '';
  }
};

interface Counters {
  at: number;
  cpu: number[][]; // [busy, total] per line of /proc/stat (0 = all)
  rx: number;
  tx: number;
  read: number;
  write: number;
}

function counters(): Counters {
  const cpu = read('/proc/stat')
    .split('\n')
    .filter((l) => /^cpu\d*\s/.test(l))
    .map((l) => {
      const v = l.trim().split(/\s+/).slice(1).map(Number);
      const idle = (v[3] ?? 0) + (v[4] ?? 0);
      const total = v.reduce((a, b) => a + b, 0);
      return [total - idle, total];
    });
  let rx = 0;
  let tx = 0;
  for (const l of read('/proc/net/dev').split('\n').slice(2)) {
    const [name, rest] = l.split(':');
    if (!rest || name!.trim() === 'lo') continue;
    const v = rest.trim().split(/\s+/).map(Number);
    rx += v[0] ?? 0;
    tx += v[8] ?? 0;
  }
  let rd = 0;
  let wr = 0;
  for (const l of read('/proc/diskstats').split('\n')) {
    const v = l.trim().split(/\s+/);
    // whole disks only (sda, vda, nvme0n1, mmcblk0), not partitions
    if (!/^(sd[a-z]+|vd[a-z]+|nvme\d+n\d+|mmcblk\d+)$/.test(v[2] ?? '')) continue;
    rd += Number(v[5] ?? 0) * 512;
    wr += Number(v[9] ?? 0) * 512;
  }
  return { at: Date.now(), cpu, rx, tx, read: rd, write: wr };
}

let last: Counters | null = null;

function take(): void {
  if (useFakes) {
    const t = Date.now() / 1000;
    const wave = (k: number) => 0.25 + 0.2 * Math.sin(t / k);
    sample.set({
      cpu: wave(7),
      cores: [wave(3), wave(5), wave(11), wave(13)],
      memTotal: 8 * 1024 ** 3,
      memUsed: 3.1 * 1024 ** 3 + Math.sin(t / 9) * 2e8,
      swapTotal: 4 * 1024 ** 3,
      swapUsed: 0.3 * 1024 ** 3,
      zram: { original: 0.9 * 1024 ** 3, compressed: 0.3 * 1024 ** 3 },
      rx: Math.max(0, 180_000 + Math.sin(t / 2) * 160_000),
      tx: Math.max(0, 22_000 + Math.sin(t / 3) * 20_000),
      read: Math.max(0, 1.2e6 + Math.sin(t / 4) * 1.1e6),
      write: Math.max(0, 4e5 + Math.sin(t / 5) * 3.8e5),
      uptime: Math.round(t % 100_000),
    });
    return;
  }
  const now = counters();
  const mem = Object.fromEntries(
    read('/proc/meminfo')
      .split('\n')
      .map((l) => /^(\w+):\s+(\d+)/.exec(l))
      .filter((m): m is RegExpExecArray => !!m)
      .map((m) => [m[1]!, Number(m[2]) * 1024])
  );
  const zr = read('/sys/block/zram0/mm_stat').trim().split(/\s+/).map(Number);
  const prev = last;
  last = now;
  const secs = prev ? Math.max(0.2, (now.at - prev.at) / 1000) : 1;
  const busy = (i: number) => {
    const a = now.cpu[i];
    const b = prev?.cpu[i];
    if (!a || !b) return 0;
    const dt = a[1]! - b[1]!;
    return dt > 0 ? Math.min(1, Math.max(0, (a[0]! - b[0]!) / dt)) : 0;
  };
  const rate = (a: number, b: number | undefined) => (b === undefined ? 0 : Math.max(0, (a - b) / secs));
  sample.set({
    cpu: busy(0),
    cores: now.cpu.slice(1).map((_, i) => busy(i + 1)),
    memTotal: mem.MemTotal ?? 0,
    memUsed: (mem.MemTotal ?? 0) - (mem.MemAvailable ?? 0),
    swapTotal: mem.SwapTotal ?? 0,
    swapUsed: (mem.SwapTotal ?? 0) - (mem.SwapFree ?? 0),
    zram: zr.length >= 2 && zr[0]! > 0 ? { original: zr[0]!, compressed: zr[1]! } : null,
    rx: rate(now.rx, prev?.rx),
    tx: rate(now.tx, prev?.tx),
    read: rate(now.read, prev?.read),
    write: rate(now.write, prev?.write),
    uptime: Math.round(Number(read('/proc/uptime').split(' ')[0]) || 0),
  });
}

const holders = new Map<number, () => void>();
let timer: NodeJS.Timeout | null = null;
let interval = 0;

function schedule(): void {
  const t = getSettings().topbar;
  const want = holders.size ? 1000 : t.netSpeed || t.monitor ? 2000 : 0;
  if (want === interval) return;
  interval = want;
  if (timer) clearInterval(timer);
  timer = null;
  if (!want) {
    last = null;
    return;
  }
  take();
  timer = setInterval(take, want);
}

export function startMonitor(): void {
  schedule();
  onSettingsChange((s, p) => {
    if (s.topbar.netSpeed !== p.topbar.netSpeed || s.topbar.monitor !== p.topbar.monitor) schedule();
  });
  // a page that shows the numbers (Diagnostics) holds the sampling while it is open
  on('monitor:hold', (e, v) => {
    const id = e.sender.id;
    if (v === true && !holders.has(id)) {
      const drop = () => {
        holders.delete(id);
        schedule();
      };
      holders.set(id, drop);
      e.sender.once('destroyed', drop);
    } else if (v === false) holders.get(id)?.();
    schedule();
  });
}
