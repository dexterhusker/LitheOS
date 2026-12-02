import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { AdminResult, GpuLive } from '../../../shared/ipc';
import { findExecutable, run, useFakes } from '../../env';
import { handle, on, topic } from '../../hub';
import { adminHelper } from '../admin';
import { getGpus } from './index';

/**
 * Settings → System → Graphics → the cards' live state: temperature, fan, clock, video memory
 * (amdgpu and Intel from sysfs/hwmon, NVIDIA from nvidia-smi), the AMD power level, and the
 * graphics mode of laptops with two cards. Sampled once a second (sysfs has no change events)
 * and only while the page holds it.
 */

const live = topic<GpuLive[]>('graphics:live', []);
const read = (f: string): string | null => {
  try {
    return readFileSync(f, 'utf8').trim();
  } catch {
    return null;
  }
};
const n = (f: string): number | null => {
  const v = read(f);
  return v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
};

/** /sys/class/drm/cardN of each PCI slot. */
function cards(): { slot: string; dir: string }[] {
  const out: { slot: string; dir: string }[] = [];
  try {
    for (const c of readdirSync('/sys/class/drm')) {
      if (!/^card\d+$/.test(c)) continue;
      const dir = path.join('/sys/class/drm', c, 'device');
      const slot = path.basename(readFileSync(path.join(dir, 'uevent'), 'utf8').match(/PCI_SLOT_NAME=(\S+)/)?.[1] ?? '');
      if (slot) out.push({ slot: slot.replace(/^0000:/, ''), dir });
    }
  } catch {
    // no DRM
  }
  return out;
}

async function sample(): Promise<void> {
  live.set(await readGpus());
}

/** Every card's state now (also what Iris answers temperatures and video memory from). */
export async function readGpus(): Promise<GpuLive[]> {
  if (useFakes) {
    const t = Date.now() / 1000;
    return getGpus().map((g, i) => ({
        slot: g.slot,
        name: g.name,
        temperature: Math.round(48 + i * 9 + Math.sin(t / 6) * 4),
        fan: g.vendor === 'nvidia' ? Math.round(1200 + Math.sin(t / 5) * 200) : null,
        clock: Math.round(800 + Math.sin(t / 3) * 400),
        vramUsed: g.vendor === 'virtual' ? null : Math.round((i + 1) * 0.9 * 1024 ** 3),
        vramTotal: g.vendor === 'virtual' ? null : (i + 1) * 4 * 1024 ** 3,
        powerLevel: g.vendor === 'amd' ? 'auto' : null,
        powerLevelPath: g.vendor === 'amd' ? '/sys/class/drm/card0/device/power_dpm_force_performance_level' : null,
      }));
  }
  const gpus = getGpus();
  const byslot = new Map(cards().map((c) => [c.slot, c.dir]));
  const out: GpuLive[] = [];
  let smi: string[] = [];
  if (gpus.some((g) => g.driver === 'nvidia') && findExecutable('nvidia-smi')) {
    smi = ((await run('nvidia-smi', ['--query-gpu=pci.bus_id,temperature.gpu,fan.speed,clocks.gr,memory.used,memory.total', '--format=csv,noheader,nounits'], 4000)) ?? '').trim().split('\n');
  }
  for (const g of gpus) {
    const dir = [...byslot.entries()].find(([slot]) => slot.endsWith(g.slot))?.[1] ?? null;
    const item: GpuLive = { slot: g.slot, name: g.name, temperature: null, fan: null, clock: null, vramUsed: null, vramTotal: null, powerLevel: null, powerLevelPath: null };
    if (g.driver === 'nvidia') {
      const row = smi.find((r) => r.toLowerCase().includes(g.slot.toLowerCase()))?.split(',').map((x) => Number(x.trim()));
      if (row) Object.assign(item, { temperature: row[1], fan: Number.isFinite(row[2]) ? row[2] : null, clock: row[3], vramUsed: (row[4] ?? 0) * 1024 ** 2, vramTotal: (row[5] ?? 0) * 1024 ** 2 });
    } else if (dir) {
      const hw = (() => {
        try {
          const h = readdirSync(path.join(dir, 'hwmon'))[0];
          return h ? path.join(dir, 'hwmon', h) : null;
        } catch {
          return null;
        }
      })();
      if (hw) {
        const temp = n(path.join(hw, 'temp1_input'));
        item.temperature = temp !== null ? Math.round(temp / 1000) : null;
        item.fan = n(path.join(hw, 'fan1_input'));
        const freq = n(path.join(hw, 'freq1_input'));
        item.clock = freq !== null ? Math.round(freq / 1e6) : null;
      }
      if (item.clock === null) item.clock = n(path.join(dir, 'drm', path.basename(path.dirname(dir)), 'gt_cur_freq_mhz'));
      item.vramUsed = n(path.join(dir, 'mem_info_vram_used'));
      item.vramTotal = n(path.join(dir, 'mem_info_vram_total'));
      const level = path.join(dir, 'power_dpm_force_performance_level');
      if (existsSync(level)) {
        item.powerLevel = read(level);
        item.powerLevelPath = level;
      }
    }
    out.push(item);
  }
  return out;
}

async function setPowerLevel(file: string, level: string): Promise<AdminResult> {
  if (!['auto', 'low', 'high'].includes(level) || !/^\/sys\/class\/drm\/card\d+\/device\/power_dpm_force_performance_level$/.test(file)) {
    return { ok: false, error: 'failed' };
  }
  const r = await adminHelper(['sysfs', file, level], 'admin.reason.gpu');
  if (r.ok) {
    // kept after a restart
    if (level === 'auto') await adminHelper(['remove-conf', 'gpu-power'], 'admin.reason.gpu');
    else await adminHelper(['write-conf', 'gpu-power'], 'admin.reason.gpu', { input: `w ${file} - - - - ${level}\n` });
  }
  await sample();
  return r;
}

/**
 * Laptops with two cards: "dedicated" makes X draw with the discrete one (PrimaryGPU),
 * "hybrid" leaves it to the integrated one with the other used on demand (PRIME offload).
 */
async function setGpuMode(mode: 'hybrid' | 'dedicated'): Promise<AdminResult> {
  const d = getGpus().find((g) => g.vendor === 'nvidia' || (g.vendor === 'amd' && getGpus().some((x) => x.vendor === 'intel')));
  if (!d) return { ok: false, error: 'failed' };
  if (mode === 'hybrid') return adminHelper(['remove-conf', 'xorg-gpu'], 'admin.reason.gpu');
  const driver = d.driver === 'nvidia' ? 'nvidia' : d.driver === 'amdgpu' ? 'amdgpu' : 'modesetting';
  const conf = `# Written by LitheOS (Settings → Graphics → Graphics mode)\nSection "OutputClass"\n  Identifier "LitheDedicated"\n  MatchDriver "${d.driver === 'nvidia' ? 'nvidia-drm' : d.driver ?? 'amdgpu'}"\n  Driver "${driver}"\n  Option "PrimaryGPU" "yes"\nEndSection\n`;
  return adminHelper(['write-conf', 'xorg-gpu'], 'admin.reason.gpu', { input: conf });
}

const holders = new Set<number>();
let timer: NodeJS.Timeout | null = null;

export function startGraphicsTelemetry(): void {
  on('graphics:hold', (e, v) => {
    const id = e.sender.id;
    if (v === true && !holders.has(id)) {
      holders.add(id);
      e.sender.once('destroyed', () => {
        holders.delete(id);
        if (!holders.size && timer) clearInterval(timer), (timer = null);
      });
    } else if (v === false) holders.delete(id);
    if (holders.size && !timer) {
      void sample();
      timer = setInterval(() => void sample(), 1000);
    } else if (!holders.size && timer) {
      clearInterval(timer);
      timer = null;
    }
  });
  handle('graphics:setPowerLevel', (_e, file, level) => (typeof file === 'string' && typeof level === 'string' ? setPowerLevel(file, level) : { ok: false, error: 'failed' }));
  handle('graphics:setGpuMode', (_e, mode) => (mode === 'hybrid' || mode === 'dedicated' ? setGpuMode(mode) : { ok: false, error: 'failed' }));
  handle('graphics:gpuMode', () => (useFakes ? 'hybrid' : existsSync('/etc/X11/xorg.conf.d/10-lithe-gpu.conf') ? 'dedicated' : 'hybrid'));
}
