import { chmodSync, unlinkSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

/**
 * A small local socket so the rest of the system can talk to LitheOS: openbox keybinds run
 * `lithe-ctl launcher` (see distro/openbox/rc.xml and /usr/local/bin/lithe-ctl).
 * One command per line; the answer is "ok" or "error <why>". Only this user can connect
 * (the socket lives in the private $XDG_RUNTIME_DIR and is mode 0600).
 */

export const socketPath = () =>
  path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), process.env.XDG_RUNTIME_DIR ? 'lithe.sock' : `lithe-${os.userInfo().uid}.sock`);

type Handler = (args: string[]) => void | string | Promise<void | string>;
const commands = new Map<string, Handler>();

/** Adds a command (`lithe-ctl <name> [args]`); returning a string reports an error. */
export function addCommand(name: string, fn: Handler): void {
  commands.set(name, fn);
}

export function startControl(): void {
  if (process.platform === 'win32') return;
  const file = socketPath();
  try {
    unlinkSync(file); // left over from the previous run
  } catch {
    // none
  }
  const server = net.createServer((sock) => {
    let buf = '';
    sock.setEncoding('utf8');
    sock.setTimeout(5000, () => sock.destroy());
    sock.on('data', (chunk: string) => {
      buf += chunk;
      if (buf.length > 4096) return sock.destroy();
      const nl = buf.indexOf('\n');
      if (nl < 0) return;
      const [cmd = '', ...args] = buf.slice(0, nl).trim().split(/\s+/);
      buf = '';
      const fn = commands.get(cmd);
      if (!fn) {
        sock.end(`error unknown command "${cmd}" (known: ${[...commands.keys()].join(', ')})\n`);
        return;
      }
      Promise.resolve()
        .then(() => fn(args))
        .then((err) => sock.end(typeof err === 'string' ? `error ${err}\n` : 'ok\n'))
        .catch((e) => sock.end(`error ${(e as Error)?.message ?? e}\n`));
    });
    sock.on('error', () => undefined);
  });
  server.on('error', (e) => console.error('[control] socket error:', e));
  server.listen(file, () => {
    try {
      chmodSync(file, 0o600);
    } catch {
      // fine
    }
  });
}
