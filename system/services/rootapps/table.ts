/**
 * Graphical programs that must run as the administrator. Their Debian launchers use pkexec,
 * which needs a polkit password agent; LitheOS has none, so they failed without a word. Only
 * what is listed here is ever run as root, always from its fixed system path: a .desktop file
 * can't point this at another program.
 */

export interface RootApp {
  /** What a .desktop file's command may call it (argv[0], exactly). */
  names: string[];
  /** What runs as root. As root, these don't call pkexec again. */
  program: string;
  /** The arguments passed on; any other is dropped. */
  arg: RegExp | null;
}

export const ROOT_APPS: RootApp[] = [
  // a disk to open
  { names: ['/usr/sbin/gparted', 'gparted'], program: '/usr/sbin/gparted', arg: /^\/dev\/[A-Za-z0-9][A-Za-z0-9_/-]{0,60}$/ },
  { names: ['/usr/bin/timeshift-launcher', 'timeshift-launcher'], program: '/usr/bin/timeshift-gtk', arg: null },
];

export function rootAppFor(argv: string[]): { app: RootApp; args: string[] } | null {
  const app = ROOT_APPS.find((a) => a.names.includes(argv[0] ?? ''));
  if (!app) return null;
  return { app, args: argv.slice(1).filter((x) => !!app.arg?.test(x)) };
}

/** From level 3 (Protected) up, LitheOS doesn't open administrator tools. */
export const blockedByLevel = (level: number | null): boolean => level !== null && level >= 3;

/**
 * The command for sudo: the screen is handed over by name (like `sudo -E`, but nothing else
 * of the user's environment reaches root).
 */
export function rootArgv(program: string, args: string[], env: { display: string; xauthority: string | null }): string[] {
  return ['/usr/bin/env', `DISPLAY=${env.display}`, ...(env.xauthority ? [`XAUTHORITY=${env.xauthority}`] : []), program, ...args];
}
