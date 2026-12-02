import { BrowserWindow, nativeImage } from 'electron';
import { picturesDir, pickFiles } from '../../surfaces/filePicker';
import type { MessageBus } from 'dbus-next';
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { translate } from '../../../shared/i18n';
import type { AccountInfo } from '../../../shared/ipc';
import { call, getAll, getSystemBus, hasOwner } from '../../dbus';
import { childEnv, HOME, run, useFakes } from '../../env';
import { handle, isStr, topic } from '../../hub';
import { fileUrl } from '../../icons';
import { adminHelper, runAsAdmin } from '../admin';
import { sudoRestricted } from '../security';
import { getSettings } from '../settings';

/**
 * The user's account: full name and picture through AccountsService (D-Bus; changing your own
 * is allowed without the administrator password), the password through `passwd` in a terminal,
 * so PAM checks the current password and the password rules as usual.
 */

const ACCOUNTS = 'org.freedesktop.Accounts';
const USER_IFACE = 'org.freedesktop.Accounts.User';
const username = os.userInfo().username;
const FACE = path.join(HOME, '.face');

const account = topic<AccountInfo>('account', { username, realName: '', picture: null });
let bus: MessageBus | null = null;
let userPath: string | null = null;

async function refresh(): Promise<void> {
  let realName = '';
  let icon = '';
  if (bus && userPath) {
    const props = await getAll(bus, ACCOUNTS, userPath, USER_IFACE).catch(() => ({}) as Record<string, any>);
    realName = (props.RealName as string) ?? '';
    icon = (props.IconFile as string) ?? '';
  } else {
    const out = await run('getent', ['passwd', username], 2000);
    realName = (out?.split(':')[4] ?? '').split(',')[0] ?? '';
  }
  if ((!icon || !existsSync(icon)) && existsSync(FACE)) icon = FACE;
  account.set({ username, realName: realName || (useFakes ? account.get().realName : ''), picture: icon && existsSync(icon) ? fileUrl(icon) : null });
}

async function setRealName(name: string): Promise<boolean> {
  if (useFakes) {
    account.set({ ...account.get(), realName: name });
    return true;
  }
  if (bus && userPath) {
    const ok = await call(bus, ACCOUNTS, userPath, USER_IFACE, 'SetRealName', 's', [name])
      .then(() => true)
      .catch(() => false);
    await refresh();
    if (ok) return true;
  }
  // (a security level may leave sudo only LitheOS's helpers)
  const r = sudoRestricted()
    ? await adminHelper(['fullname', name], 'admin.reason.account')
    : await runAsAdmin(['chfn', '-f', name, username], 'admin.reason.account');
  await refresh();
  return r.ok;
}

async function choosePicture(parent: BrowserWindow | null): Promise<boolean> {
  const lang = getSettings().language;
  const chosen = await pickFiles(
    {
      mode: 'open',
      title: translate(lang, 'settings.account.choosePicture'),
      defaultPath: picturesDir(HOME),
      extensions: ['png', 'jpg', 'jpeg'],
      pictures: true,
    },
    parent
  );
  const file = chosen?.[0];
  if (!file) return false;
  const img = nativeImage.createFromPath(file);
  if (img.isEmpty()) return false;
  // a square crop from the middle, 256 px
  const { width, height } = img.getSize();
  const side = Math.min(width, height);
  const square = img.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side });
  writeFileSync(FACE, square.resize({ width: 256, height: 256, quality: 'best' }).toPNG());
  if (bus && userPath) {
    await call(bus, ACCOUNTS, userPath, USER_IFACE, 'SetIconFile', 's', [FACE]).catch((e) =>
      console.error('[account] SetIconFile:', (e as Error).message)
    );
  }
  await refresh();
  return true;
}

type PasswordResult = { ok: true } | { ok: false; error: 'wrong' | 'weak' | 'failed'; message?: string };

/** Runs `passwd` in a pseudo-terminal and answers its prompts (English, LC_ALL=C). */
function changePassword(current: string, next: string): Promise<PasswordResult> {
  if (useFakes) {
    return Promise.resolve(
      current !== 'password'
        ? { ok: false, error: 'wrong' }
        : next.length < 8
          ? { ok: false, error: 'weak', message: 'BAD PASSWORD: The password is shorter than 8 characters' }
          : { ok: true }
    );
  }
  return new Promise((resolve) => {
    const p = spawn('script', ['-qec', 'passwd', '/dev/null'], {
      env: { ...childEnv(), LC_ALL: 'C', LANG: 'C' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let all = '';
    let pending = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), 20_000);
    const onData = (d: Buffer) => {
      const text = d.toString();
      all += text;
      pending += text;
      if (!/password:\s*$/i.test(pending)) return;
      const prompt = pending;
      pending = '';
      if (/current|\(current\)/i.test(prompt)) p.stdin.write(`${current}\n`);
      else p.stdin.write(`${next}\n`);
    };
    p.stdout.on('data', onData);
    p.stderr.on('data', onData);
    p.on('error', () => resolve({ ok: false, error: 'failed' }));
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && /updated successfully/i.test(all)) return resolve({ ok: true });
      if (/Authentication token manipulation error|Authentication failure|incorrect/i.test(all)) {
        return resolve({ ok: false, error: 'wrong' });
      }
      const bad = /BAD PASSWORD:? ?(.*)/i.exec(all)?.[1] ?? /(too short|too simple|palindrome|dictionary word)/i.exec(all)?.[0];
      if (bad) return resolve({ ok: false, error: 'weak', message: bad.trim() });
      resolve({ ok: false, error: 'failed', message: all.trim().split('\n').slice(-2).join(' ') });
    });
  });
}

export function startAccount(): void {
  handle('account:setRealName', (_e, name) => (isStr(name, 120) && !/[:,\n]/.test(name) ? setRealName(name.trim()) : false));
  handle('account:choosePicture', (e) => choosePicture(BrowserWindow.fromWebContents(e.sender)));
  handle('account:changePassword', (_e, current, next) =>
    isStr(current, 256) && isStr(next, 256) && next.length > 0 ? changePassword(current, next) : { ok: false, error: 'failed' }
  );
  void (async () => {
    if (useFakes) {
      account.set({ username, realName: 'Alex Morgan', picture: null });
      return;
    }
    bus = await getSystemBus();
    if (bus && (await hasOwner(bus, ACCOUNTS))) {
      const [p] = await call(bus, ACCOUNTS, '/org/freedesktop/Accounts', ACCOUNTS, 'FindUserByName', 's', [username]).catch(
        () => [null]
      );
      userPath = (p as string) ?? null;
    }
    await refresh();
  })();
}
