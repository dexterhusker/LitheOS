import { app } from 'electron';
import type { AdminResult, GpuInfo, GraphicsInfo, GraphicsSettings, VmKind } from '../../../shared/ipc';
import { applyCompositor, compositorBackend, lookFrom } from '../../compositor';
import { findExecutable, run, spawnDetached, useFakes } from '../../env';
import { handle, on, topic } from '../../hub';
import { isX11Session } from '../../x11';
import { runAsAdmin } from '../admin';
import { getSettings, onSettingsChange } from '../settings';
import { startGraphicsTelemetry } from './telemetry';

/**
 * Settings → System → Graphics: the graphics cards and the driver each one uses (NVIDIA's own
 * driver can be installed with apt), whether LitheOS draws with the GPU, what picom draws the
 * desktop effects with, and the guest tools of a virtual machine (VirtualBox, VMware,
 * QEMU/KVM), which LitheOS starts itself because they are X11 clients of this session.
 */

/** The acceleration setting LitheOS was started with (main.ts, before "ready"). */
let startedWith: GraphicsSettings['acceleration'] = 'auto';
/** The compositor setting LitheOS was started with ('off' and back need a restart). */
let startedCompositorOff = false;
export const setStartedAcceleration = (a: GraphicsSettings['acceleration'], compositorOff: boolean) => {
  startedWith = a;
  startedCompositorOff = compositorOff;
};
/** A game in full screen (services/gaming): picom then lets full-screen windows skip it. */
let gameRunning = false;
export function setGameRunning(on: boolean): void {
  if (gameRunning === on) return;
  gameRunning = on;
  if (!startedCompositorOff) void applyLook();
}

function applyLook(): Promise<void> {
  return applyCompositor(lookFrom(getSettings(), gameRunning)).then((ok) => {
    compositorError = !ok;
    void refresh();
  });
}

const info = topic<GraphicsInfo>('graphics', {
  gpus: [],
  accelerated: false,
  startedWith: 'auto',
  startedCompositorOff: false,
  renderer: null,
  compositor: null,
  compositorError: false,
  nvidia: null,
  vm: null,
  busy: null,
});

let renderer: string | null = null;
let compositorError = false;
let busy: GraphicsInfo['busy'] = null;

// ------------------------------------------------------------------ graphics cards

const VENDORS: Record<string, GpuInfo['vendor']> = {
  '10de': 'nvidia',
  '1002': 'amd',
  '8086': 'intel',
  '15ad': 'virtual', // VMware
  '80ee': 'virtual', // VirtualBox
  '1af4': 'virtual', // virtio
  '1b36': 'virtual', // QEMU (qxl)
  '1234': 'virtual', // QEMU standard VGA
};

/** Graphics cards from `lspci -vmm -nn -k` (records separated by blank lines). */
export function parseLspci(text: string): GpuInfo[] {
  const out: GpuInfo[] = [];
  for (const block of text.split(/\n\s*\n/)) {
    const field = (k: string) => new RegExp(`^${k}:\\s*(.*)$`, 'm').exec(block)?.[1]?.trim() ?? '';
    const cls = field('Class');
    if (!/\[(0300|0302|0380)\]/.test(cls)) continue;
    const vendorRaw = field('Vendor');
    const deviceRaw = field('Device');
    const vendorId = /\[([0-9a-f]{4})\]$/.exec(vendorRaw)?.[1] ?? '';
    const strip = (s: string) => s.replace(/\s*\[[0-9a-f]{4}\]$/, '');
    out.push({
      slot: field('Slot'),
      vendor: VENDORS[vendorId] ?? 'other',
      name: `${strip(vendorRaw).replace(/ Corporation| Inc\.|, Inc\.| \[AMD\/ATI\]/g, '')} ${strip(deviceRaw)}`.trim(),
      driver: field('Driver') || null,
    });
  }
  return out;
}

async function gpus(): Promise<GpuInfo[]> {
  if (useFakes) {
    return [
      { slot: '00:02.0', vendor: 'intel', name: 'Intel UHD Graphics 620', driver: 'i915' },
      { slot: '01:00.0', vendor: 'nvidia', name: 'NVIDIA GA107M [GeForce RTX 3050 Mobile]', driver: nvidiaFakeInstalled ? 'nvidia' : 'nouveau' },
    ];
  }
  const out = await run('lspci', ['-vmm', '-nn', '-k'], 4000);
  return out ? parseLspci(out) : [];
}

// ------------------------------------------------------------------ NVIDIA

let nvidiaFakeInstalled = false;

async function packageInstalled(pkg: string): Promise<boolean> {
  const out = await run('dpkg-query', ['-W', '-f=${Status}', pkg], 3000);
  return !!out && out.includes('install ok installed');
}

/** The package nvidia-detect recommends for this card (nvidia-driver, nvidia-tesla-535-driver...). */
async function nvidiaPackage(): Promise<string> {
  if (!useFakes && findExecutable('nvidia-detect')) {
    const out = (await run('nvidia-detect', [], 8000)) ?? '';
    const m = /install the\s+(\S+)\s+package/.exec(out);
    if (m && /^[a-z0-9.+-]+$/.test(m[1]!)) return m[1]!;
  }
  return 'nvidia-driver';
}

async function installNvidia(): Promise<AdminResult> {
  const pkg = await nvidiaPackage();
  setBusy('nvidia');
  try {
    // the kernel module is built for the running kernel: its headers come along. Debian only
    // *recommends* these, and the system is installed without recommends, so they are named:
    // nvidia-smi (Iris reads the card's memory with it), libcuda1, and the Vulkan driver file
    // (llama.cpp's Vulkan build finds the card through it).
    const script = `set -e; apt-get update; apt-get install -y "linux-headers-$(uname -r)" ${pkg} firmware-nvidia-graphics nvidia-smi libcuda1 nvidia-vulkan-icd libvulkan1`;
    const r = await runAsAdmin(['sh', '-c', script], 'admin.reason.driver', 40 * 60_000);
    if (r.ok && useFakes) nvidiaFakeInstalled = true;
    return r;
  } finally {
    setBusy(null);
  }
}

// ------------------------------------------------------------------ virtual machines

interface GuestTools {
  /** The program that shows the tools are installed. */
  bin: string;
  /** Debian package with the desktop part. */
  pkg: string;
  /** Processes of this session to start (each puts itself in the background). */
  start: string[][];
  /** Running process name. */
  proc: string;
  /** Root service started after installing. */
  service?: string;
  /** Extra steps before installing (VirtualBox comes from Debian's fasttrack repository). */
  prepare?: string;
}

const FASTTRACK =
  'apt-get update; apt-get install -y fasttrack-archive-keyring; ' +
  'echo "deb [signed-by=/usr/share/keyrings/fasttrack-archive-keyring.gpg] https://fasttrack.debian.net/debian-fasttrack/ trixie-fasttrack main contrib" > /etc/apt/sources.list.d/fasttrack.list';

const TOOLS: Partial<Record<VmKind, GuestTools>> = {
  virtualbox: {
    bin: 'VBoxClient',
    pkg: 'virtualbox-guest-x11',
    // screen size follows the VM window, shared clipboard, drag and drop, seamless mode
    start: [['VBoxClient', '--vmsvga'], ['VBoxClient', '--clipboard'], ['VBoxClient', '--draganddrop'], ['VBoxClient', '--seamless']],
    proc: 'VBoxClient',
    service: 'virtualbox-guest-utils',
    prepare: FASTTRACK,
  },
  vmware: {
    bin: 'vmware-user-suid-wrapper',
    pkg: 'open-vm-tools-desktop',
    start: [['vmware-user-suid-wrapper']],
    proc: 'vmtoolsd',
    service: 'open-vm-tools',
  },
  kvm: {
    bin: 'spice-vdagent',
    pkg: 'spice-vdagent',
    start: [['spice-vdagent']],
    proc: 'spice-vdagent',
  },
};

let vmKind: VmKind | null = null;
let fakeToolsRunning = true;

async function detectVm(): Promise<VmKind | null> {
  if (useFakes) return 'virtualbox';
  const out = ((await run('systemd-detect-virt', ['--vm'], 3000)) ?? 'none').trim();
  if (out === 'oracle') return 'virtualbox';
  if (out === 'vmware') return 'vmware';
  if (out === 'kvm' || out === 'qemu') return 'kvm';
  if (out === 'none' || !out) return null;
  return 'other';
}

async function toolsState(kind: VmKind | null): Promise<NonNullable<GraphicsInfo['vm']>['tools']> {
  const t = kind ? TOOLS[kind] : undefined;
  if (!t) return 'unsupported';
  if (useFakes) return fakeToolsRunning ? 'running' : 'missing';
  if (!findExecutable(t.bin)) return 'missing';
  return (await run('pgrep', ['-x', t.proc], 2000)) ? 'running' : 'installed';
}

/** Starts the guest tools' session programs when they are installed but not running. */
async function startGuestTools(): Promise<void> {
  const t = vmKind ? TOOLS[vmKind] : undefined;
  if (!t || useFakes || !isX11Session() || !findExecutable(t.bin)) return;
  if (await run('pgrep', ['-x', t.proc], 2000)) return;
  for (const argv of t.start) await spawnDetached(argv);
  console.log(`[graphics] started the ${vmKind} guest tools`);
}

async function installGuestTools(): Promise<AdminResult> {
  const t = vmKind ? TOOLS[vmKind] : undefined;
  if (!t) return { ok: false, error: 'failed' };
  setBusy('guest');
  try {
    const steps = [t.prepare, `apt-get update; apt-get install -y ${t.pkg}`, t.service ? `systemctl start ${t.service} || true` : null];
    const r = await runAsAdmin(['sh', '-c', `set -e; ${steps.filter(Boolean).join('; ')}`], 'admin.reason.guestTools', 20 * 60_000);
    if (r.ok) {
      if (useFakes) fakeToolsRunning = true;
      await startGuestTools();
    }
    return r;
  } finally {
    setBusy(null);
  }
}

// ------------------------------------------------------------------ publishing

function setBusy(b: GraphicsInfo['busy']): void {
  busy = b;
  void refresh();
}

/** Read everything again (e.g. once the compositor is known, at start-up). */
export const refreshGraphics = () => void refresh();
/** The graphics cards as last read (and the driver each uses). */
export const getGpus = (): GpuInfo[] => info.get().gpus;

async function refresh(): Promise<void> {
  const list = await gpus();
  const hasNvidia = list.some((g) => g.vendor === 'nvidia');
  const nvidiaPkg = hasNvidia ? await nvidiaPackage() : null;
  info.set({
    gpus: list,
    accelerated: String(app.getGPUFeatureStatus().gpu_compositing ?? '').startsWith('enabled'),
    startedWith,
    startedCompositorOff,
    renderer,
    compositor: compositorBackend(),
    compositorError,
    nvidia: hasNvidia
      ? {
          package: nvidiaPkg!,
          installed: list.some((g) => g.driver === 'nvidia') || (!useFakes && (await packageInstalled(nvidiaPkg!))),
        }
      : null,
    vm: vmKind ? { kind: vmKind, tools: await toolsState(vmKind), package: TOOLS[vmKind]?.pkg ?? null } : null,
    busy,
  });
}

/** Logs the input devices (pointer trouble in VMs: which kind of device the mouse is). */
async function logInputDevices(): Promise<void> {
  if (!isX11Session() || useFakes || !findExecutable('xinput')) return;
  const out = await run('xinput', ['list', '--short'], 3000);
  if (out) console.log(`[input] devices:\n${out.trim()}`);
}

export function startGraphics(): void {
  startGraphicsTelemetry();
  void app
    .getGPUInfo('complete')
    .then((g) => {
      const aux = (g as { auxAttributes?: { glRenderer?: string; glVersion?: string } }).auxAttributes;
      renderer = aux?.glRenderer || null;
      console.log(`[gpu] renderer: ${aux?.glRenderer ?? '?'} (${aux?.glVersion ?? '?'}); features: ${JSON.stringify(app.getGPUFeatureStatus())}`);
      void refresh();
    })
    .catch((e) => console.error('[gpu] no GPU info:', e?.message ?? e));

  void detectVm().then(async (k) => {
    vmKind = k;
    await startGuestTools();
    await refresh();
  });
  void logInputDevices();

  // picom's look (renderer, vsync, corners, blur, fading): applied at once when it changes;
  // a slider being dragged (glass) restarts picom once it settles.
  let timer: NodeJS.Timeout | null = null;
  onSettingsChange((s, prev) => {
    if (startedCompositorOff || s.graphics.compositor === 'off') return; // needs a restart
    if (JSON.stringify(lookFrom(s)) === JSON.stringify(lookFrom(prev))) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void applyLook(), 600);
  });

  handle('graphics:refresh', async () => {
    await refresh();
    return true;
  });
  handle('graphics:installNvidia', () => installNvidia());
  handle('graphics:installGuestTools', () => installGuestTools());
  on('graphics:startGuestTools', () => void startGuestTools().then(refresh));
  void refresh();
}
