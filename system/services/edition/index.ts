import { existsSync, readFileSync, watch } from 'node:fs';
import { isEdition, type EditionFile } from '../../../shared/editions';
import type { AdminResult, EditionState } from '../../../shared/ipc';
import { childEnv, debounce, runWithInput, useFakes } from '../../env';
import { handle, topic } from '../../hub';
import { adminHelper } from '../admin';
import { runJob } from '../features';
import { isInstalledSystem } from '../installer';

/**
 * Which LitheOS edition this computer has (/etc/lithe/edition.json, written by lithe-install),
 * and finishing it: the edition's apps that couldn't be downloaded while installing (no
 * internet) are installed from Settings later ("Finish setting up Lithe Home").
 */

const FILE = '/etc/lithe/edition.json';
const LIVE: EditionState = { edition: null, installed: false, addons: [], iris: false, securityLevel: 2, multiarch: false, pending: { apt: [], flatpak: [] } };

const names = (v: unknown, re: RegExp): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && re.test(x)) : []);
const PKG = /^[a-z0-9][a-z0-9.+-]*(:i386)?$/;
const APP = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

function parse(text: string): EditionState {
  const j = JSON.parse(text) as Record<string, unknown>;
  const pending = (j.pending && typeof j.pending === 'object' ? j.pending : {}) as Record<string, unknown>;
  return {
    edition: isEdition(j.edition) ? j.edition : null,
    installed: true,
    addons: names(j.addons, /^[a-z]{2,20}$/),
    irisPulse: j.irisPulse !== false,
    iris: j.iris === true,
    irisModel: typeof j.irisModel === 'string' && /^(iris-\d+b)?$/.test(j.irisModel) ? j.irisModel : '',
    securityLevel: typeof j.securityLevel === 'number' ? Math.min(5, Math.max(0, Math.round(j.securityLevel))) : 2,
    multiarch: j.multiarch === true,
    pending: { apt: names(pending.apt, PKG), flatpak: names(pending.flatpak, APP) },
  };
}

function read(): EditionState {
  if (useFakes) {
    // Development: LITHE_FAKE_EDITION=gaming (with apps still to install), or the live USB
    const e = process.env.LITHE_FAKE_EDITION;
    if (!isEdition(e)) return { ...LIVE, installed: process.env.LITHE_FAKE_INSTALLED === '1' };
    return { ...LIVE, edition: e, installed: true, pending: fakePending };
  }
  try {
    return existsSync(FILE) ? parse(readFileSync(FILE, 'utf8')) : { ...LIVE, installed: isInstalledSystem() };
  } catch (e) {
    console.error('[edition] unreadable', FILE, e);
    return LIVE;
  }
}

let fakePending = { apt: ['steam-installer', 'lutris'], flatpak: ['com.heroicgameslauncher.hgl'] };
const state = topic<EditionState>('edition', LIVE);
export const getEdition = (): EditionState => state.get();

/** Of these packages, the ones not installed. */
async function missingApt(pkgs: string[]): Promise<string[]> {
  if (!pkgs.length) return [];
  const r = await runWithInput('dpkg-query', ['-W', '-f=${Package}:${Architecture} ${db:Status-Status}\n', ...pkgs.map((p) => p.replace(/:i386$/, ''))], '', {
    env: { ...childEnv(), LC_ALL: 'C' },
    timeout: 15_000,
  });
  const installed = new Set(
    r.stdout
      .split('\n')
      .filter((l) => l.endsWith(' installed'))
      .flatMap((l) => {
        const [nameArch] = l.split(' ');
        const [name, arch] = nameArch!.split(':');
        return arch === 'i386' ? [`${name}:i386`] : [name!];
      })
  );
  return pkgs.filter((p) => !installed.has(p));
}

async function missingFlatpaks(ids: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const id of ids) {
    const r = await runWithInput('flatpak', ['info', '--system', id], '', { timeout: 10_000 });
    if (r.code !== 0) out.push(id);
  }
  return out;
}

/** Installs what the edition still lacks, then writes down what (if anything) still does. */
async function finish(): Promise<AdminResult> {
  const s = state.get();
  if (!s.edition) return { ok: false, error: 'failed' };
  if (useFakes) {
    const r = await runJob('edition', ['apt-install', ...s.pending.apt], 'admin.reason.edition', [
      'dlstatus:steam-installer:20:Downloading steam-installer',
      'pmstatus:lutris:60:Installing lutris',
      'Installing com.heroicgameslauncher.hgl 90%',
    ]);
    if (r.ok) {
      fakePending = { apt: [], flatpak: [] };
      state.set(read());
    }
    return r;
  }
  let result: AdminResult = { ok: true };
  if (s.pending.apt.length) {
    const r = await runJob('edition', ['apt-install', ...s.pending.apt], 'admin.reason.edition');
    if (!r.ok) result = r;
    if (!r.ok && r.error === 'cancelled') return r;
  }
  if (s.pending.flatpak.length) {
    const r = await runJob('edition', ['flatpak-install', ...s.pending.flatpak], 'admin.reason.edition');
    if (!r.ok) result = r;
  }
  const pending = { apt: await missingApt(s.pending.apt), flatpak: await missingFlatpaks(s.pending.flatpak) };
  const file: EditionFile = { edition: s.edition, addons: s.addons, irisPulse: s.irisPulse, iris: s.iris, irisModel: s.irisModel, securityLevel: s.securityLevel, multiarch: s.multiarch, pending };
  const w = await adminHelper(['write-conf', 'edition'], 'admin.reason.edition', { input: `${JSON.stringify(file, null, 2)}\n` });
  if (!w.ok && result.ok) result = w;
  state.set(read());
  return result;
}

export function startEdition(): void {
  state.set(read());
  handle('edition:finish', () => finish());
  if (useFakes || !existsSync('/etc/lithe')) return;
  try {
    const changed = debounce(() => state.set(read()), 300);
    watch('/etc/lithe', (_ev, file) => {
      if (file === 'edition.json') changed();
    });
  } catch (e) {
    console.error('[edition] cannot watch', FILE, e);
  }
}
