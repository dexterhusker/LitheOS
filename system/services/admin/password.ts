import { existsSync } from 'node:fs';
import os from 'node:os';
import { findExecutable, runWithInput, useFakes } from '../../env';

/**
 * Whether this is the signed-in user's password (the lock screen, and changes that lower the
 * computer's protection). Checked with unix_chkpwd, the helper PAM itself uses to check the
 * user's own password: it reads it on stdin and only says yes or no. Nothing is stored.
 * Development: the password is "password".
 */
export async function checkPassword(password: string): Promise<boolean> {
  if (useFakes) {
    await new Promise((r) => setTimeout(r, 400));
    return password === 'password';
  }
  const helper = ['/usr/sbin/unix_chkpwd', '/sbin/unix_chkpwd'].find((p) => existsSync(p)) ?? findExecutable('unix_chkpwd');
  if (!helper) {
    console.error('[password] unix_chkpwd is missing: cannot check passwords');
    return false;
  }
  const r = await runWithInput(helper, [os.userInfo().username, 'nullok'], `${password}\0`, { timeout: 10_000 });
  return r.code === 0;
}
