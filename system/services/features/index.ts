import { existsSync, watch } from 'node:fs';
import { FEATURE_IDS, FEATURES, type FeatureId, type FeatureState, type JobProgress } from '../../../shared/features';
import type { TranslationKey } from '../../../shared/i18n';
import { debounce, findExecutable, useFakes } from '../../env';
import { handle, topic } from '../../hub';
import { adminHelper, type AdminRun } from '../admin';

/**
 * Optional parts of the system (shared/features.ts): which are installed, and installing one
 * ("Install & Enable" in Settings). Watches dpkg's status file, so something installed in a
 * terminal shows up too.
 *
 * Long administrator jobs (installs, updates, the edition) report through one topic,
 * 'admin:job', so any page can show their progress: runJob().
 */

/** Development: LITHE_FAKE_FEATURES = "all", "none", or the installed ones ("printing,zram"). */
const fakeInstalled = new Set<FeatureId>(
  (() => {
    const v = process.env.LITHE_FAKE_FEATURES;
    if (v === 'all') return FEATURE_IDS;
    if (v === 'none') return [];
    if (v) return v.split(',') as FeatureId[];
    // by default a few are missing, so their install cards can be seen
    return FEATURE_IDS.filter((f) => !['firewall', 'dot', 'printing', 'scanning', 'argyll'].includes(f));
  })()
);

function probe(id: FeatureId): boolean {
  if (useFakes) return fakeInstalled.has(id);
  const p = FEATURES[id].probe;
  return p.startsWith('/') ? existsSync(p) : !!findExecutable(p);
}

const read = (): FeatureState => Object.fromEntries(FEATURE_IDS.map((f) => [f, probe(f)])) as FeatureState;

const features = topic<FeatureState>('features', Object.fromEntries(FEATURE_IDS.map((f) => [f, false])) as FeatureState);
const IDLE: JobProgress = { job: null, percent: null, line: '', result: null };
const job = topic<JobProgress>('admin:job', IDLE);

export const hasFeature = (id: FeatureId): boolean => features.get()[id];
export const refreshFeatures = (): void => features.set(read());

const listeners = new Set<(s: FeatureState) => void>();
/** Called when what is installed changes. */
export function onFeaturesChange(cb: (s: FeatureState) => void): void {
  listeners.add(cb);
}

/** apt's "pmstatus:pkg:42.5:Installing x" and similar lines → a percentage. */
function percentOf(line: string): number | null {
  const apt = /^(?:pm|dl)status:[^:]*:([\d.]+):/.exec(line);
  if (apt) return Math.round(Number(apt[1]));
  const flat = /(\d{1,3})%/.exec(line); // flatpak
  return flat ? Math.min(100, Number(flat[1])) : null;
}

let running: Promise<unknown> = Promise.resolve();

/**
 * Runs a long lithe-admin job, one at a time, publishing its progress on 'admin:job'.
 * `fakeLines` acts the job out in development.
 */
export function runJob(name: string, args: string[], reason: TranslationKey, fakeLines: string[] = []): Promise<AdminRun> {
  const next = running.then(async () => {
    job.set({ job: name, percent: null, line: '', result: null });
    let percent: number | null = null;
    let last = 0;
    const onLine = (line: string) => {
      const p = percentOf(line);
      if (p !== null) percent = p;
      const text = line.startsWith('pmstatus:') || line.startsWith('dlstatus:') ? line.split(':').slice(3).join(':') : line;
      // at most every 150 ms: apt prints a lot
      if (Date.now() - last > 150) {
        last = Date.now();
        job.set({ job: name, percent, line: text.trim(), result: null });
      }
    };
    if (useFakes && fakeLines.length) {
      // the password dialog, then the lines one by one
      const r = await adminHelper(args, reason);
      if (r.ok) {
        for (const l of fakeLines) {
          onLine(l);
          await new Promise((res) => setTimeout(res, 300));
        }
      }
      job.set({ job: null, percent: null, line: '', result: r.ok ? 'ok' : r.error === 'cancelled' ? 'cancelled' : 'failed', message: r.ok ? undefined : r.message });
      return r;
    }
    const r = await adminHelper(args, reason, { onLine });
    job.set({ job: null, percent: null, line: '', result: r.ok ? 'ok' : r.error === 'cancelled' ? 'cancelled' : 'failed', message: r.ok ? undefined : r.message });
    refreshFeatures();
    return r;
  });
  running = next.catch(() => undefined);
  return next;
}

async function install(id: FeatureId): Promise<AdminRun> {
  const pkgs = [...FEATURES[id].apt];
  const r = await runJob(
    `feature:${id}`,
    ['apt-install', ...pkgs],
    'admin.reason.feature',
    pkgs.flatMap((p, i) => [`dlstatus:${p}:${(i * 100) / pkgs.length}:Downloading ${p}`, `pmstatus:${p}:${((i + 1) * 100) / pkgs.length}:Installing ${p}`])
  );
  if (useFakes && r.ok) fakeInstalled.add(id);
  refreshFeatures();
  return r;
}

export function startFeatures(): void {
  features.set(read());
  features.onChange((s) => {
    for (const cb of listeners) cb(s);
  });
  handle('features:install', (_e, id) => (FEATURE_IDS.includes(id as FeatureId) ? install(id as FeatureId) : { ok: false, error: 'failed' }));
  if (useFakes) return;
  // dpkg rewrites its status file after every install or removal
  try {
    const changed = debounce(refreshFeatures, 1500);
    watch('/var/lib/dpkg', (_ev, file) => {
      if (file === 'status') changed();
    });
  } catch (e) {
    console.error('[features] cannot watch dpkg:', e);
  }
}
