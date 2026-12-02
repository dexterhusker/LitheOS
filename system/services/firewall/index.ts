import { readFileSync, watch } from 'node:fs';
import type { AdminResult, FirewallState } from '../../../shared/ipc';
import { debounce, useFakes } from '../../env';
import { handle, isStr, topic } from '../../hub';
import { adminHelper } from '../admin';
import { hasFeature, onFeaturesChange } from '../features';

/**
 * Settings → Network → Firewall: ufw. Whether it is on and its default policies are read from
 * its own files (readable by everyone, watched); the list of rules needs the administrator
 * (ufw only shows it to root), so it is read when asked. Changes go through lithe-admin, many
 * at once with one password ("ufw-batch").
 */

const EMPTY: FirewallState = { installed: false, enabled: false, incoming: 'deny', outgoing: 'allow', rules: null };
const state = topic<FirewallState>('firewall', EMPTY);

/** Ready-made groups of rules (Settings shows them as switches). */
export const PRESETS: Record<string, string[]> = {
  ssh: ['22/tcp'],
  kdeconnect: ['1714:1764/tcp', '1714:1764/udp'],
  webdev: ['3000/tcp', '5173/tcp', '8000:8080/tcp'],
  streaming: ['47984:48010/tcp', '47998:48010/udp'],
  lan: ['from 10.0.0.0/8', 'from 172.16.0.0/12', 'from 192.168.0.0/16'],
};

let fake: FirewallState = { installed: true, enabled: false, incoming: 'deny', outgoing: 'allow', rules: ['22/tcp ALLOW IN Anywhere'] };

function policy(v: string | undefined): FirewallState['incoming'] {
  return v === 'ACCEPT' ? 'allow' : v === 'REJECT' ? 'reject' : 'deny';
}

function read(): void {
  if (useFakes) {
    state.set({ ...fake, installed: hasFeature('firewall') });
    return;
  }
  if (!hasFeature('firewall')) {
    state.set(EMPTY);
    return;
  }
  try {
    const conf = readFileSync('/etc/ufw/ufw.conf', 'utf8');
    const def = readFileSync('/etc/default/ufw', 'utf8');
    const get = (text: string, key: string) => new RegExp(`^${key}="?(\\w+)"?`, 'm').exec(text)?.[1];
    state.set({
      ...state.get(),
      installed: true,
      enabled: get(conf, 'ENABLED') === 'yes',
      incoming: policy(get(def, 'DEFAULT_INPUT_POLICY')),
      outgoing: policy(get(def, 'DEFAULT_OUTPUT_POLICY')),
    });
  } catch (e) {
    console.error('[firewall] cannot read ufw settings:', (e as Error).message);
  }
}

/** Rules as `ufw status numbered` lists them ("[ 1] 22/tcp ALLOW IN Anywhere"). */
async function loadRules(): Promise<AdminResult> {
  if (useFakes) {
    const r = await adminHelper(['ufw', 'numbered'], 'admin.reason.firewall');
    if (r.ok) state.set({ ...state.get(), rules: fake.rules });
    return r;
  }
  const r = await adminHelper(['ufw', 'numbered'], 'admin.reason.firewall');
  if (r.ok) {
    const rules = (r.stdout ?? '')
      .split('\n')
      .map((l) => /^\[\s*\d+\]\s+(.*)$/.exec(l)?.[1]?.replace(/\s+/g, ' ').trim())
      .filter((x): x is string => !!x);
    state.set({ ...state.get(), rules });
  }
  return r;
}

/** Several ufw actions (each like "allow 22/tcp"), one password. */
async function batch(actions: string[]): Promise<AdminResult> {
  const ok = actions.every((a) => /^[a-z]+( [\w./:]+){0,3}$/.test(a));
  if (!ok || !actions.length) return { ok: false, error: 'failed' };
  const r = await adminHelper(['ufw-batch'], 'admin.reason.firewall', { input: `${actions.join('\n')}\n` });
  if (useFakes && r.ok) {
    for (const a of actions) {
      const [verb, ...rest] = a.split(' ');
      if (verb === 'enable') fake.enabled = true;
      else if (verb === 'disable') fake.enabled = false;
      else if (verb === 'default') fake = { ...fake, [rest[1] === 'incoming' ? 'incoming' : 'outgoing']: rest[0] as FirewallState['incoming'] };
      else if (verb === 'allow' || verb === 'deny') fake.rules = [...(fake.rules ?? []), `${rest.join(' ')} ${verb.toUpperCase()} IN Anywhere`];
      else if (verb === 'delete') fake.rules = (fake.rules ?? []).filter((_, i) => i !== Number(rest[0]) - 1);
    }
  }
  read();
  if (state.get().rules) await loadRules();
  return r;
}

export function startFirewall(): void {
  read();
  onFeaturesChange(() => read());
  if (!useFakes) {
    const again = debounce(read, 300);
    for (const dir of ['/etc/ufw', '/etc/default']) {
      try {
        watch(dir, again);
      } catch {
        // not installed yet: features change reads again
      }
    }
  }
  handle('firewall:rules', () => loadRules());
  handle('firewall:batch', (_e, list) => (Array.isArray(list) && list.every((x) => isStr(x, 80)) ? batch(list as string[]) : { ok: false, error: 'failed' }));
}
