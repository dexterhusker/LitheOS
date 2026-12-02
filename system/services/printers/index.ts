import { existsSync, watch } from 'node:fs';
import type { AdminResult, PrintersState } from '../../../shared/ipc';
import { childEnv, debounce, findExecutable, run, runWithInput, spawnDetached, useFakes } from '../../env';
import { handle, isStr, topic } from '../../hub';
import { adminHelper } from '../admin';
import { hasFeature, onFeaturesChange } from '../features';

/**
 * Settings → Bluetooth & Devices → Printers & Scanners, through CUPS's own tools: printers
 * and their queues (lpstat), the default one (lpoptions, this user's), a test page (lp),
 * finding printers on the network or USB and adding them driverless (lithe-admin: lpinfo,
 * lpadmin), and scanners (SANE's scanimage). CUPS's state folder is watched.
 */

const state = topic<PrintersState>('printers', { printers: [], jobs: [], scanners: [], found: null, scanning: false });
const env = () => ({ ...childEnv(), LC_ALL: 'C' });

let fake: PrintersState = {
  printers: [{ name: 'Office_Laser', description: 'Brother HL-L2350DW', state: 'idle', isDefault: true, uri: 'ipp://brother.local/ipp/print' }],
  jobs: [{ id: 'Office_Laser-12', printer: 'Office_Laser', title: 'Invoice.pdf', size: 84_000 }],
  scanners: [{ id: 'escl:https://brother.local:443', name: 'Brother DCP-L2550DN (network)' }],
  found: null,
  scanning: false,
};

async function read(): Promise<void> {
  if (useFakes) return state.set({ ...fake });
  if (!hasFeature('printing')) return state.set({ ...state.get(), printers: [], jobs: [] });
  const p = (await runWithInput('lpstat', ['-l', '-p'], '', { env: env(), timeout: 6000 })).stdout;
  const d = (await runWithInput('lpstat', ['-d'], '', { env: env(), timeout: 4000 })).stdout;
  const v = (await runWithInput('lpstat', ['-v'], '', { env: env(), timeout: 4000 })).stdout;
  const o = (await runWithInput('lpstat', ['-o'], '', { env: env(), timeout: 4000 })).stdout;
  const def = /system default destination: (\S+)/.exec(d)?.[1] ?? null;
  const uris = new Map([...v.matchAll(/^device for (\S+): (\S+)/gm)].map((m) => [m[1]!, m[2]!]));
  const printers: PrintersState['printers'] = [];
  let cur: PrintersState['printers'][number] | null = null;
  for (const line of p.split('\n')) {
    const m = /^printer (\S+) (?:is )?(idle|now printing|disabled)/.exec(line);
    if (m) {
      cur = { name: m[1]!, description: m[1]!, state: m[2] === 'idle' ? 'idle' : m[2] === 'disabled' ? 'stopped' : 'printing', isDefault: m[1] === def, uri: uris.get(m[1]!) ?? '' };
      printers.push(cur);
    } else if (cur && /^\s+Description: (.+)/.test(line)) cur.description = /^\s+Description: (.+)/.exec(line)![1]!.trim();
  }
  const jobs = o
    .split('\n')
    .map((l) => /^(\S+)-(\d+)\s+\S+\s+(\d+)/.exec(l))
    .filter((x): x is RegExpExecArray => !!x)
    .map((x) => ({ id: `${x[1]}-${x[2]}`, printer: x[1]!, title: `#${x[2]}`, size: Number(x[3]) }));
  state.set({ ...state.get(), printers, jobs });
}

async function readScanners(): Promise<void> {
  if (useFakes || !hasFeature('scanning')) return;
  const out = (await run('scanimage', ['-L'], 20_000)) ?? '';
  const scanners = [...out.matchAll(/device `([^']+)' is a (.+)$/gm)].map((m) => ({ id: m[1]!, name: m[2]!.trim() }));
  state.set({ ...state.get(), scanners });
}

/** Printers CUPS can find (network: IPP/AirPrint; USB), not yet added. */
async function discover(): Promise<AdminResult> {
  state.set({ ...state.get(), scanning: true });
  if (useFakes) {
    const r = await adminHelper(['printer-discover'], 'admin.reason.feature');
    await new Promise((res) => setTimeout(res, 1200));
    state.set({ ...state.get(), scanning: false, found: r.ok ? [{ uri: 'ipp://hp-envy.local/ipp/print', name: 'HP ENVY 6000 series' }, { uri: 'usb://Canon/PIXMA%20G3010', name: 'Canon PIXMA G3010 (USB)' }] : null });
    return r;
  }
  const r = await adminHelper(['printer-discover'], 'admin.reason.feature', { timeoutMs: 60_000 });
  const known = new Set(state.get().printers.map((p) => p.uri));
  const found = (r.stdout ?? '')
    .split('\n')
    .map((l) => /^\S+\s+((?:ipp|ipps|dnssd|usb|socket|lpd)s?:\/\/\S+)/.exec(l)?.[1])
    .filter((u): u is string => !!u && !known.has(u))
    .map((uri) => ({ uri, name: decodeURIComponent(uri.replace(/^\w+:\/\//, '').split(/[/?]/)[0]!.replace(/\._.*$/, '')) }));
  state.set({ ...state.get(), scanning: false, found: r.ok ? found : null });
  return r;
}

async function add(uri: string, name: string): Promise<AdminResult> {
  const id = name.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'Printer';
  const r = await adminHelper(['printer-add', id, uri], 'admin.reason.feature', { timeoutMs: 60_000 });
  if (useFakes && r.ok) fake = { ...fake, printers: [...fake.printers, { name: id, description: name, state: 'idle', isDefault: false, uri }] };
  state.set({ ...state.get(), found: (state.get().found ?? []).filter((f) => f.uri !== uri) });
  await read();
  return r;
}

async function remove(name: string): Promise<AdminResult> {
  const r = await adminHelper(['printer-remove', name], 'admin.reason.feature');
  if (useFakes && r.ok) fake = { ...fake, printers: fake.printers.filter((p) => p.name !== name) };
  await read();
  return r;
}

async function setDefault(name: string): Promise<boolean> {
  if (useFakes) {
    fake = { ...fake, printers: fake.printers.map((p) => ({ ...p, isDefault: p.name === name })) };
    await read();
    return true;
  }
  const ok = (await run('lpoptions', ['-d', name], 5000)) !== null;
  await read();
  return ok;
}

async function testPage(name: string): Promise<boolean> {
  if (useFakes) return true;
  const page = ['/usr/share/cups/data/testprint', '/usr/share/cups/data/default-testpage.pdf'].find((p) => existsSync(p));
  return !!page && (await run('lp', ['-d', name, '-t', 'LitheOS test page', page], 10_000)) !== null;
}

async function cancelJob(id: string): Promise<boolean> {
  if (useFakes) {
    fake = { ...fake, jobs: fake.jobs.filter((j) => j.id !== id) };
    await read();
    return true;
  }
  const ok = (await run('cancel', [id], 5000)) !== null;
  await read();
  return ok;
}

const PRINTER = /^[A-Za-z0-9_-]{1,60}$/;

export function startPrinters(): void {
  void read();
  void readScanners();
  onFeaturesChange(() => {
    void read();
    void readScanners();
  });
  if (!useFakes) {
    const again = debounce(() => void read(), 500);
    for (const dir of ['/etc/cups', '/var/spool/cups']) {
      try {
        watch(dir, again);
      } catch {
        // no CUPS yet, or not readable: the page refreshes after each action
      }
    }
  }
  handle('printers:refresh', async () => {
    await read();
    await readScanners();
    return true;
  });
  handle('printers:discover', () => discover());
  handle('printers:add', (_e, uri, name) => (isStr(uri, 400) && isStr(name, 120) ? add(uri, name) : { ok: false, error: 'failed' }));
  handle('printers:remove', (_e, name) => (isStr(name, 60) && PRINTER.test(name) ? remove(name) : { ok: false, error: 'failed' }));
  handle('printers:setDefault', (_e, name) => (isStr(name, 60) && PRINTER.test(name) ? setDefault(name) : false));
  handle('printers:test', (_e, name) => (isStr(name, 60) && PRINTER.test(name) ? testPage(name) : false));
  handle('printers:cancel', (_e, id) => (isStr(id, 80) && /^[\w-]+$/.test(id) ? cancelJob(id) : false));
  handle('printers:openScanner', () => {
    const app = ['simple-scan', 'skanlite', 'xsane'].find((x) => findExecutable(x));
    if (app) void spawnDetached([app]);
    return !!app;
  });

}
