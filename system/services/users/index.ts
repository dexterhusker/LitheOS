import { existsSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clipboard } from 'electron';
import type { AdminResult, KeysState, LocalUser, NtpState } from '../../../shared/ipc';
import { HOME, run, useFakes } from '../../env';
import { handle, isBool, isStr, topic } from '../../hub';
import { adminHelper } from '../admin';
import { hasFeature, onFeaturesChange } from '../features';

/**
 * Settings → Account → Other users, Time → automatic time, and Privacy → Encryption & keys:
 * the people with an account here (and who may administer), adding and removing them
 * (lithe-admin), network time (timedatectl), the user's SSH and GPG keys, and whether the
 * disk is encrypted.
 */

const users = topic<LocalUser[]>('users', []);
const ntp = topic<NtpState | null>('time:ntp', null);
const keys = topic<KeysState>('keys', { ssh: [], gpg: [], encrypted: null });

const NAME = /^[a-z_][a-z0-9_-]{0,30}$/;

// ------------------------------------------------------------------ users

let fakeUsers: LocalUser[] = [
  { name: os.userInfo().username, realName: 'Dexter', admin: true, current: true },
  { name: 'guest', realName: 'Guest', admin: false, current: false },
];

async function readUsers(): Promise<void> {
  if (useFakes) {
    users.set(fakeUsers);
    return;
  }
  try {
    const sudo = (readFileSync('/etc/group', 'utf8').split('\n').find((l) => l.startsWith('sudo:'))?.split(':')[3] ?? '').split(',');
    const me = os.userInfo().username;
    const list = readFileSync('/etc/passwd', 'utf8')
      .split('\n')
      .map((l) => l.split(':'))
      .filter((f) => Number(f[2]) >= 1000 && Number(f[2]) < 60000 && !/nologin|false$/.test(f[6] ?? ''))
      .map((f) => ({ name: f[0]!, realName: (f[4] ?? '').split(',')[0] ?? '', admin: sudo.includes(f[0]!), current: f[0] === me }));
    users.set(list);
  } catch (e) {
    console.error('[users] cannot read accounts:', (e as Error).message);
  }
}

async function addUser(name: string, realName: string, password: string, admin: boolean): Promise<AdminResult> {
  if (!NAME.test(name) || ['root', 'daemon', 'bin', 'sys'].includes(name) || /[:\n]/.test(realName) || !password) return { ok: false, error: 'failed' };
  const input = `${Buffer.from(realName || name).toString('base64')}\n${Buffer.from(password).toString('base64')}\n`;
  const r = await adminHelper(['user-add', name], 'admin.reason.users', { input });
  if (r.ok && admin) await adminHelper(['user-admin', name, 'on'], 'admin.reason.users');
  if (useFakes && r.ok) fakeUsers = [...fakeUsers, { name, realName, admin, current: false }];
  await readUsers();
  return r;
}

async function removeUser(name: string): Promise<AdminResult> {
  if (!NAME.test(name) || name === os.userInfo().username) return { ok: false, error: 'failed' };
  const r = await adminHelper(['user-del', name], 'admin.reason.users');
  if (useFakes && r.ok) fakeUsers = fakeUsers.filter((u) => u.name !== name);
  await readUsers();
  return r;
}

async function setAdmin(name: string, on: boolean): Promise<AdminResult> {
  if (!NAME.test(name)) return { ok: false, error: 'failed' };
  const r = await adminHelper(['user-admin', name, on ? 'on' : 'off'], 'admin.reason.users');
  if (useFakes && r.ok) fakeUsers = fakeUsers.map((u) => (u.name === name ? { ...u, admin: on } : u));
  await readUsers();
  return r;
}

// ------------------------------------------------------------------ network time

let fakeNtp = true;
async function readNtp(): Promise<void> {
  if (useFakes) {
    const supported = hasFeature('timesync');
    return ntp.set({ enabled: supported && fakeNtp, supported });
  }
  const out = await run('timedatectl', ['show', '-p', 'NTP', '-p', 'CanNTP'], 4000);
  ntp.set(out === null ? null : parseNtp(out));
}

/** `timedatectl show`: "CanNTP=no" means no service can set the clock. */
export const parseNtp = (out: string): NtpState => ({
  enabled: /^NTP=yes$/m.test(out),
  supported: /^CanNTP=yes$/m.test(out),
});

async function setNtp(on: boolean): Promise<AdminResult> {
  await readNtp();
  // never run a command that can only fail ("NTP not supported")
  if (ntp.get()?.supported === false) return { ok: false, error: 'failed' };
  const r = await adminHelper(['ntp', on ? 'on' : 'off'], 'admin.reason.time');
  if (useFakes && r.ok) fakeNtp = on;
  await readNtp();
  return r;
}

// ------------------------------------------------------------------ keys

const SSH = path.join(HOME, '.ssh');

async function readKeys(): Promise<void> {
  if (useFakes) {
    keys.set({
      ssh: [{ file: 'id_ed25519.pub', type: 'ssh-ed25519', comment: 'dexter@lithe-pc', fingerprint: 'SHA256:3fQk…Zp1M' }],
      gpg: [{ id: '8F2C1A0B7D3E4F56', uid: 'Dexter <dexter@example.org>', created: '2026-03-14' }],
      encrypted: false,
    });
    return;
  }
  const ssh: KeysState['ssh'] = [];
  try {
    for (const f of readdirSync(SSH).filter((n) => n.endsWith('.pub'))) {
      const [type = '', , ...comment] = readFileSync(path.join(SSH, f), 'utf8').trim().split(/\s+/);
      const fp = (await run('ssh-keygen', ['-l', '-f', path.join(SSH, f)], 4000)) ?? '';
      ssh.push({ file: f, type, comment: comment.join(' '), fingerprint: /\s(SHA256:\S+)/.exec(fp)?.[1] ?? '' });
    }
  } catch {
    // no ~/.ssh
  }
  const gpg: KeysState['gpg'] = [];
  const out = (await run('gpg', ['--list-secret-keys', '--with-colons'], 6000)) ?? '';
  let cur: KeysState['gpg'][number] | null = null;
  for (const line of out.split('\n')) {
    const f = line.split(':');
    if (f[0] === 'sec') {
      cur = { id: f[4] ?? '', uid: '', created: f[5] ? new Date(Number(f[5]) * 1000).toISOString().slice(0, 10) : '' };
      gpg.push(cur);
    } else if (f[0] === 'uid' && cur && !cur.uid) cur.uid = f[9] ?? '';
  }
  // the system disk is encrypted if something under / is a LUKS mapping
  const lsblk = (await run('lsblk', ['-no', 'TYPE,MOUNTPOINTS'], 4000)) ?? '';
  const encrypted = lsblk ? lsblk.split('\n').some((l) => /^crypt\s+.*(^|\s)\/(\s|$)/.test(l.trim()) || /^crypt/.test(l.trim())) : null;
  keys.set({ ssh, gpg, encrypted });
}

/** A new ed25519 key without passphrase (one can be added later with ssh-keygen -p). */
async function newSshKey(): Promise<boolean> {
  if (useFakes) {
    await readKeys();
    return true;
  }
  let file = path.join(SSH, 'id_ed25519');
  for (let i = 2; existsSync(file); i += 1) file = path.join(SSH, `id_ed25519_${i}`);
  const ok = (await run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', `${os.userInfo().username}@${os.hostname()}`, '-f', file], 15_000)) !== null;
  await readKeys();
  return ok;
}

function copySshKey(file: string): boolean {
  if (!/^[\w.-]+\.pub$/.test(file)) return false;
  try {
    clipboard.writeText(useFakes ? 'ssh-ed25519 AAAAC3Nz… dexter@lithe-pc' : readFileSync(path.join(SSH, file), 'utf8').trim());
    return true;
  } catch {
    return false;
  }
}

export function startUsers(): void {
  void readUsers();
  void readNtp();
  // a time service installed (from the row's own button, or in a terminal)
  onFeaturesChange(() => void readNtp());
  handle('users:refresh', async () => {
    await readUsers();
    return true;
  });
  handle('users:add', (_e, name, realName, pw, admin) =>
    isStr(name, 32) && isStr(realName, 100) && isStr(pw, 512) && isBool(admin) ? addUser(name, realName, pw, admin) : { ok: false, error: 'failed' }
  );
  handle('users:remove', (_e, name) => (isStr(name, 32) ? removeUser(name) : { ok: false, error: 'failed' }));
  handle('users:setAdmin', (_e, name, on) => (isStr(name, 32) && isBool(on) ? setAdmin(name, on) : { ok: false, error: 'failed' }));
  handle('time:setNtp', (_e, on) => (isBool(on) ? setNtp(on) : { ok: false, error: 'failed' }));
  handle('keys:refresh', async () => {
    await readKeys();
    return true;
  });
  handle('keys:newSsh', () => newSshKey());
  handle('keys:copySsh', (_e, f) => (isStr(f, 200) ? copySshKey(f) : false));
}
