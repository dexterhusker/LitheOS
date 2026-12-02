import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { DiskInfo, DiskPartition, InstallerProbe, InstallPlan, InstallProgress } from '../../../shared/ipc';
import { CONFIG_DIR, findExecutable, run, runStreaming, useFakes } from '../../env';
import { handle, topic } from '../../hub';
import { streamAsAdmin } from '../admin';
import { getSettings } from '../settings';
import { prepareHome } from './home';
import { editionInfo, editionPackages, isEdition } from '../../../shared/editions';
import { canSplitResidency, IRIS_RUNTIME, irisTierInfo, isIrisTier } from '../../../shared/iris';
import { continueYaml, writeContinueConfig } from '../iris/continue';
import { parseLspci } from '../graphics';

/**
 * The installer's look at the computer (Install LitheOS, stage 01 and 03): processor, memory,
 * graphics cards and their video memory, firmware (UEFI or BIOS, Secure Boot) and the disks
 * with their partitions. Read-only: nothing here changes a disk. (Installing itself comes
 * later: a root helper will carry out the plan the installer only shows for now.)
 */

interface LsblkDev {
  name: string;
  path: string;
  size: number;
  model?: string | null;
  type: string;
  fstype?: string | null;
  mountpoint?: string | null;
  label?: string | null;
  partlabel?: string | null;
  parttypename?: string | null;
  rm?: boolean;
  tran?: string | null;
  pttype?: string | null;
  children?: LsblkDev[];
}

function osOf(p: LsblkDev): DiskPartition['os'] {
  const t = `${p.parttypename ?? ''} ${p.partlabel ?? ''} ${p.label ?? ''}`.toLowerCase();
  if (p.fstype === 'ntfs' && !/recovery/.test(t)) return 'windows';
  if (/microsoft reserved/.test(t)) return 'windows';
  if (p.fstype === 'ext4' || p.fstype === 'btrfs' || p.fstype === 'xfs') return 'linux';
  return null;
}

function kindOf(p: LsblkDev): DiskPartition['kind'] {
  const t = (p.parttypename ?? '').toLowerCase();
  if (/efi system/.test(t) || (p.fstype === 'vfat' && /efi/i.test(p.partlabel ?? p.label ?? ''))) return 'esp';
  if (p.fstype === 'swap' || /swap/.test(t)) return 'swap';
  if (/microsoft reserved|bios boot/.test(t)) return 'reserved';
  if (/recovery|windows re/.test(`${t} ${(p.label ?? '').toLowerCase()}`)) return 'recovery';
  return 'data';
}

/** Disks from `lsblk -J -b` (installable ones: disks, not loop devices or CD drives). */
export function parseLsblk(json: string): DiskInfo[] {
  const out: DiskInfo[] = [];
  let devs: LsblkDev[] = [];
  try {
    devs = (JSON.parse(json) as { blockdevices?: LsblkDev[] }).blockdevices ?? [];
  } catch {
    return out;
  }
  for (const d of devs) {
    if (d.type !== 'disk' || /^(loop|sr|zram|ram)/.test(d.name)) continue;
    const parts = (d.children ?? []).filter((c) => c.type === 'part');
    const partitions: DiskPartition[] = parts.map((p) => ({
      path: p.path,
      size: Number(p.size) || 0,
      fstype: p.fstype ?? null,
      label: p.label || p.partlabel || null,
      mount: p.mountpoint ?? null,
      kind: kindOf(p),
      os: osOf(p),
    }));
    const used = partitions.reduce((n, p) => n + p.size, 0);
    const size = Number(d.size) || 0;
    const oses = new Set(partitions.map((p) => p.os).filter(Boolean));
    const all = [d, ...(d.children ?? [])];
    out.push({
      path: d.path,
      model: (d.model ?? '').trim() || d.name,
      size,
      free: Math.max(0, size - used),
      transport: d.tran ?? null,
      removable: !!d.rm,
      table: d.pttype === 'gpt' ? 'gpt' : d.pttype === 'dos' ? 'msdos' : null,
      partitions,
      os: oses.has('windows') ? 'windows' : oses.has('linux') ? 'linux' : null,
      liveMedium: all.some((c) => c.mountpoint === '/run/live/medium'),
    });
  }
  return out;
}

async function disks(): Promise<DiskInfo[]> {
  if (useFakes) return FAKE_DISKS;
  const out = await run(
    'lsblk',
    ['-J', '-b', '-o', 'NAME,PATH,SIZE,MODEL,TYPE,FSTYPE,MOUNTPOINT,LABEL,PARTLABEL,PARTTYPENAME,RM,TRAN,PTTYPE'],
    5000
  );
  return out ? parseLsblk(out) : [];
}

/** Anything above this is a placeholder, not memory (Mesa's software renderer reports 2^32-1 MB). */
const MAX_VRAM = 96 * 1024 ** 3;
const plausible = (b: number | null) => (b && b > 64 * 1024 ** 2 && b <= MAX_VRAM ? b : null);

/**
 * Dedicated video memory in bytes: amdgpu reports it in sysfs, NVIDIA's driver through
 * nvidia-smi, Mesa through glxinfo (only when OpenGL really runs on the card: a VM or the
 * software renderer report nonsense). Integrated and virtual cards share the main memory: null.
 */
async function vram(): Promise<number | null> {
  try {
    for (const card of readdirSync('/sys/class/drm')) {
      const f = `/sys/class/drm/${card}/device/mem_info_vram_total`;
      if (/^card\d+$/.test(card) && existsSync(f)) {
        const v = plausible(Number(readFileSync(f, 'utf8').trim()));
        if (v) return v;
      }
    }
  } catch {
    // no sysfs
  }
  if (findExecutable('nvidia-smi')) {
    const mb = Number((await run('nvidia-smi', ['--query-gpu=memory.total', '--format=csv,noheader,nounits'], 5000))?.trim().split('\n')[0]);
    const v = plausible(mb * 1024 * 1024);
    if (v) return v;
  }
  if (findExecutable('glxinfo')) {
    const out = (await run('glxinfo', ['-B'], 5000)) ?? '';
    const m = /Dedicated video memory:\s*(\d+)\s*MB/i.exec(out);
    if (m && /Accelerated: yes/.test(out) && !/llvmpipe|softpipe|SVGA3D|virgl/i.test(out)) return plausible(Number(m[1]) * 1024 * 1024);
  }
  return null;
}

function secureBoot(): boolean | null {
  try {
    const dir = '/sys/firmware/efi/efivars';
    const f = readdirSync(dir).find((n) => n.startsWith('SecureBoot-'));
    if (!f) return null;
    const b = readFileSync(`${dir}/${f}`);
    return b[b.length - 1] === 1; // 4 bytes of attributes, then the value
  } catch {
    return null;
  }
}

/** The graphics cards, with the dedicated card's own memory where it can be read. */
export async function probeGraphics(): Promise<InstallerProbe['gpus']> {
  if (useFakes) return [{ name: 'NVIDIA GA104 [GeForce RTX 3060 Ti]', vendor: 'nvidia', vram: 8 * 1024 ** 3 }];
  const list = parseLspci((await run('lspci', ['-vmm', '-nn', '-k'], 4000)) ?? '');
  const v = await vram();
  // the measured memory belongs to the dedicated card (NVIDIA/AMD), never to an iGPU or a VM's
  return list.map((g) => ({ name: g.name, vendor: g.vendor, vram: g.vendor === 'nvidia' || g.vendor === 'amd' ? v : null }));
}

async function probe(): Promise<InstallerProbe> {
  const cpus = os.cpus();
  if (useFakes) {
    await new Promise((r) => setTimeout(r, 300));
    return {
      cpu: 'AMD Ryzen 7 5800X 8-Core Processor',
      cores: 16,
      arch: 'x86_64',
      memory: 16 * 1024 ** 3,
      gpus: await probeGraphics(),
      firmware: 'uefi',
      secureBoot: true,
      disks: FAKE_DISKS,
    };
  }
  return {
    cpu: (cpus[0]?.model ?? '').replace(/\s+/g, ' ').trim(),
    cores: cpus.length,
    arch: os.arch() === 'x64' ? 'x86_64' : os.arch(),
    memory: os.totalmem(),
    gpus: await probeGraphics(),
    firmware: existsSync('/sys/firmware/efi') ? 'uefi' : 'bios',
    secureBoot: secureBoot(),
    disks: await disks(),
  };
}

const GB = 1024 ** 3;
const FAKE_DISKS: DiskInfo[] = [
  {
    path: '/dev/nvme0n1',
    model: 'Samsung SSD 980 PRO 1TB',
    size: 1000 * GB,
    free: 0,
    transport: 'nvme',
    removable: false,
    table: 'gpt',
    os: 'windows',
    liveMedium: false,
    partitions: [
      { path: '/dev/nvme0n1p1', size: 0.26 * GB, fstype: 'vfat', label: 'EFI system partition', mount: null, kind: 'esp', os: null },
      { path: '/dev/nvme0n1p2', size: 0.016 * GB, fstype: null, label: 'Microsoft reserved partition', mount: null, kind: 'reserved', os: 'windows' },
      { path: '/dev/nvme0n1p3', size: 998.9 * GB, fstype: 'ntfs', label: 'Windows', mount: null, kind: 'data', os: 'windows' },
      { path: '/dev/nvme0n1p4', size: 0.8 * GB, fstype: 'ntfs', label: 'Recovery', mount: null, kind: 'recovery', os: null },
    ],
  },
  {
    path: '/dev/sda',
    model: 'WDC WD20EZBX-00AYRA0',
    size: 2000 * GB,
    free: 1200 * GB,
    transport: 'sata',
    removable: false,
    table: 'gpt',
    os: null,
    liveMedium: false,
    partitions: [{ path: '/dev/sda1', size: 800 * GB, fstype: 'ext4', label: 'Games', mount: null, kind: 'data', os: null }],
  },
  {
    path: '/dev/sdb',
    model: 'SanDisk Ultra USB 3.0',
    size: 32 * GB,
    free: 0,
    transport: 'usb',
    removable: true,
    table: 'msdos',
    os: null,
    liveMedium: true,
    partitions: [{ path: '/dev/sdb1', size: 32 * GB, fstype: 'iso9660', label: 'LitheOS', mount: '/run/live/medium', kind: 'data', os: null }],
  },
];

// ------------------------------------------------------------------ installing

/** The installed system (not the live USB): LitheOS starts locked, the installer is hidden. */
export const isInstalledSystem = (): boolean => existsSync('/etc/lithe/installed') || process.env.LITHE_FAKE_INSTALLED === '1';

const HELPER = process.env.LITHE_INSTALL_HELPER || '/usr/local/sbin/lithe-install';
const EMPTY_PROGRESS: InstallProgress = { state: 'idle', step: 0, percent: 0, iris: null, copy: null, log: [], error: null, logFile: null };
const progress = topic<InstallProgress>('installer:progress', EMPTY_PROGRESS);

const LOCALES: Record<string, string> = { en: 'en_US.UTF-8', es: 'es_ES.UTF-8', ca: 'ca_ES.UTF-8' };
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

function validSnapshots(v: unknown): InstallPlan['snapshots'] {
  const o = (v && typeof v === 'object' ? v : null) as Record<string, unknown> | null;
  if (!o || !['boot', 'hourly', 'daily', 'weekly', 'monthly'].includes(o.every as string)) return null;
  const keep = typeof o.keep === 'number' ? Math.round(Math.min(30, Math.max(1, o.keep))) : 5;
  return { every: o.every as NonNullable<InstallPlan['snapshots']>['every'], keep };
}

/** Checks the plan the page sends (the helper checks everything again as root). */
async function validPlan(p: unknown): Promise<InstallPlan | null> {
  const x = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
  const kb = (x.keyboard && typeof x.keyboard === 'object' ? x.keyboard : {}) as Record<string, unknown>;
  const str = (v: unknown, re: RegExp) => (typeof v === 'string' && re.test(v) ? v : null);
  const iris = x.iris === true && x.edition !== 'light';
  const plan = {
    disk: str(x.disk, /^\/dev\/[a-z0-9]+$/),
    label: str(x.label, /^[A-Za-z0-9_ -]{1,16}$/) ?? 'LitheOS',
    hostname: str(x.hostname, /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/),
    username: str(x.username, /^[a-z_][a-z0-9_-]{0,30}$/),
    realName: typeof x.realName === 'string' && x.realName.length <= 100 && !/[:\n]/.test(x.realName) ? x.realName : null,
    password: typeof x.password === 'string' && x.password.length >= 1 && x.password.length <= 512 ? x.password : null,
    timeZone: str(x.timeZone, /^[A-Za-z0-9_+/-]{1,64}$/) ?? 'UTC',
    keyboard: { layout: str(kb.layout, /^[a-z]{2,8}$/) ?? 'us', variant: str(kb.variant, /^[a-zA-Z0-9_-]{0,30}$/) ?? '' },
    edition: isEdition(x.edition) ? x.edition : 'home',
    addons: Array.isArray(x.addons) ? x.addons.filter((a): a is string => typeof a === 'string' && /^[a-z]{2,20}$/.test(a)).slice(0, 30) : [],
    installEmpty: x.installEmpty === true,
    irisPulse: x.irisPulse === true,
    iris,
    // only a known tier's name: where it comes from and its checksum are LitheOS's own
    irisModel: iris && isIrisTier(x.irisModel) ? x.irisModel : ('' as const),
    securityLevel: typeof x.securityLevel === 'number' && x.securityLevel >= 0 && x.securityLevel <= 5 ? Math.round(x.securityLevel) : 2,
    snapshots: validSnapshots(x.snapshots),
  };
  if (!plan.disk || !plan.hostname || !plan.username || plan.realName === null || !plan.password) return null;
  // only a disk the probe found, and never the live USB
  const disk = (await disks()).find((d) => d.path === plan.disk);
  if (!disk || disk.liveMedium) return null;
  return plan as InstallPlan;
}

/** Lines of log the page keeps (the whole log is /var/log/lithe-install.log). */
const LOG_LINES = 1500;

/**
 * The helper's output, line by line. Copying the system writes one line per file (tens of
 * thousands), so the page is updated at most every 100 ms with the latest state.
 */
let pending: InstallProgress | null = null;
let flushTimer: NodeJS.Timeout | null = null;
function flush(): void {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  if (pending) progress.set(pending);
  pending = null;
}
function update(fn: (p: InstallProgress) => InstallProgress, now = false): void {
  pending = fn(pending ?? progress.get());
  if (now) flush();
  else flushTimer ??= setTimeout(flush, 100);
}
const withLog = (p: InstallProgress, line: string) => {
  const log = p.log.length >= LOG_LINES ? p.log.slice(-(LOG_LINES - 1)) : p.log.slice();
  log.push(line);
  return log;
};

function addLog(line: string): void {
  const m = /^@@(STEP|PROGRESS|COPY|IRIS|ERROR|DONE)\s*(.*)$/.exec(line);
  if (!m) {
    if (line.trim()) update((p) => ({ ...p, log: withLog(p, line) }));
    return;
  }
  const arg = m[2] ?? '';
  if (m[1] === 'STEP') update((p) => ({ ...p, step: Number(arg) || p.step }));
  else if (m[1] === 'PROGRESS') update((p) => ({ ...p, percent: Math.min(100, Number(arg) || 0) }));
  else if (m[1] === 'IRIS') update((p) => ({ ...p, iris: Math.min(100, Number(arg) || 0) }));
  else if (m[1] === 'COPY') {
    const c = /^(\d+)\s?(.*)$/.exec(arg);
    if (!c) return;
    const file = c[2] ?? '';
    update((p) => ({ ...p, copy: { percent: Math.min(100, Number(c[1])), file }, log: file ? withLog(p, `  ${file}`) : p.log }));
  } else if (m[1] === 'ERROR') update((p) => ({ ...p, error: arg, log: withLog(p, `ERROR: ${arg}`) }), true);
  else update((p) => ({ ...p, percent: 100 }), true);
}

/** Development: the helper only checks the plan (--dry-run), then the steps are acted out. */
async function fakeInstall(planFile: string, irisModel: boolean): Promise<boolean> {
  if (existsSync(HELPER)) {
    const r = await runStreaming('bash', [HELPER, '--dry-run', planFile], '', addLog);
    rmSync(planFile, { force: true });
    if (r.code !== 0) return false;
  } else rmSync(planFile, { force: true });
  for (let step = 1; step <= 6; step += 1) {
    addLog(`@@STEP ${step}`);
    addLog(`(test mode) step ${step}: nothing is written`);
    if (step === 4 && irisModel) {
      for (let pct = 0; pct <= 100; pct += 10) {
        addLog(`@@IRIS ${pct}`);
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    if (step === 2) {
      // act out the copy: a few hundred made-up files
      for (let f = 1; f <= 400; f += 1) {
        addLog(`@@COPY ${Math.floor((f * 100) / 400)} /usr/share/test/file-${f}`);
        if (f % 40 === 0) await new Promise((r) => setTimeout(r, 120));
      }
    }
    for (let i = 0; i < 5; i += 1) {
      await new Promise((r) => setTimeout(r, 250));
      addLog(`@@PROGRESS ${Math.round(((step - 1) * 5 + i + 1) * (100 / 30))}`);
    }
  }
  addLog('@@DONE');
  return true;
}

async function install(p: unknown): Promise<boolean> {
  if (progress.get().state === 'running') return false;
  const plan = await validPlan(p);
  if (!plan) {
    progress.set({ ...EMPTY_PROGRESS, state: 'failed', error: 'invalid plan' });
    return false;
  }
  pending = null;
  progress.set({ ...EMPTY_PROGRESS, state: 'running', step: 1, logFile: useFakes ? null : '/var/log/lithe-install.log' });
  // the plan (with the password) only in the private runtime folder, readable by this user
  const dir = process.env.XDG_RUNTIME_DIR && existsSync(process.env.XDG_RUNTIME_DIR) ? process.env.XDG_RUNTIME_DIR : os.tmpdir();
  const planFile = path.join(dir, `lithe-install-${process.pid}.plan`);
  // the edition's packages, one per line ("apt name" / "flatpak id"), next to the plan
  const pk = editionPackages(plan.edition, plan.addons, plan.installEmpty);
  const packagesFile = path.join(dir, 'lithe-install-packages.list');
  const sysctl = Object.entries(editionInfo(plan.edition).systemProfile.sysctl).map(([key, v]) => `sysctl ${key}=${v}`);
  writeFileSync(packagesFile, [...pk.apt.map((n) => `apt ${n}`), ...pk.flatpak.map((n) => `flatpak ${n}`), ...sysctl].join('\n') + '\n');
  // Iris: what was chosen reaches the new user's settings; the model is downloaded in step 4
  // (not at levels 4 and 5, which keep Iris off the network)
  const settings = structuredClone(getSettings());
  settings.iris = { ...settings.iris, pulse: plan.irisPulse, llm: plan.iris, model: plan.irisModel };
  const model = plan.irisModel && plan.securityLevel < 4 ? irisTierInfo(plan.irisModel) : null;
  const homeDir = prepareHome(path.join(dir, 'lithe-install-home'), plan.username, settings, CONFIG_DIR);
  // with the coding editions, the editor's assistant is pointed at Iris from the start
  if (model && plan.irisModel && (plan.edition === 'pro' || plan.edition === 'max')) {
    const gpus = await probeGraphics();
    const hardware = { ram: os.totalmem(), vram: Math.max(0, ...gpus.map((g) => g.vram ?? 0)), gpu: null };
    writeContinueConfig(homeDir, continueYaml([plan.irisModel], plan.irisModel, canSplitResidency(hardware)), true);
  }
  const lines = {
    DISK: plan.disk,
    FIRMWARE: existsSync('/sys/firmware/efi') ? 'uefi' : 'bios',
    LABEL: plan.label,
    HOSTNAME: plan.hostname,
    USERNAME: plan.username,
    REALNAME_B64: b64(plan.realName),
    PASSWORD_B64: b64(plan.password),
    TIMEZONE: plan.timeZone,
    LOCALE: LOCALES[getSettings().language] ?? 'en_US.UTF-8',
    KB_LAYOUT: plan.keyboard.layout,
    KB_VARIANT: plan.keyboard.variant,
    SETTINGS_DIR: homeDir,
    EDITION: plan.edition,
    ADDONS: plan.addons.join(','),
    INSTALL_EMPTY: plan.installEmpty ? '1' : '0',
    IRIS: plan.iris ? '1' : '0',
    IRIS_PULSE: plan.irisPulse ? '1' : '0',
    IRIS_MODEL: plan.irisModel,
    IRIS_MODEL_FILE: model?.file ?? '',
    IRIS_MODEL_URL: model?.url ?? '',
    IRIS_MODEL_SIZE: String(model?.size ?? ''),
    IRIS_MODEL_SHA256: model?.sha256 ?? '',
    IRIS_RUNTIME_VERSION: IRIS_RUNTIME.version,
    IRIS_RUNTIME_URL: IRIS_RUNTIME.url,
    IRIS_RUNTIME_SIZE: String(IRIS_RUNTIME.size),
    IRIS_RUNTIME_SHA256: IRIS_RUNTIME.sha256,
    SECURITY_LEVEL: String(plan.securityLevel),
    MULTIARCH: editionInfo(plan.edition).multiarch ? '1' : '0',
    PACKAGES_FILE: packagesFile,
    SNAPSHOTS: plan.snapshots ? `${plan.snapshots.every}:${plan.snapshots.keep}` : '',
  };
  writeFileSync(planFile, `${Object.entries(lines).map(([k, v]) => `${k}=${v}`).join('\n')}\n`, { mode: 0o600 });

  let ok: boolean;
  if (useFakes) ok = await fakeInstall(planFile, !!model);
  else if (!existsSync(HELPER)) {
    rmSync(planFile, { force: true });
    addLog('@@ERROR the installer helper is missing (/usr/local/sbin/lithe-install): this ISO is too old');
    ok = false;
  } else {
    const r = await streamAsAdmin([HELPER, planFile], 'admin.reason.install', addLog);
    rmSync(planFile, { force: true }); // the helper deletes it; never leave it behind
    ok = r.ok;
    if (!r.ok && r.error === 'cancelled') {
      progress.set({ ...EMPTY_PROGRESS });
      return false;
    }
    if (!r.ok && !progress.get().error) addLog(`@@ERROR ${r.error}${!r.ok && r.message ? `: ${r.message}` : ''}`);
  }
  flush();
  const p2 = progress.get();
  progress.set({ ...p2, state: ok ? 'done' : 'failed', percent: ok ? 100 : p2.percent });
  console.log(`[installer] ${ok ? 'installed' : 'failed'} on ${plan.disk}`);
  return ok;
}

export function startInstaller(): void {
  handle('installer:probe', () => probe());
  handle('installer:install', (_e, plan) => install(plan));
}
