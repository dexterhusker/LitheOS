/**
 * Security Levels (0-5): what the pages and the system share. The levels themselves are
 * enforced by one program, the root helper lithe-security (distro/live-build/.../sbin).
 */

export const SECURITY_LEVELS = [0, 1, 2, 3, 4, 5] as const;

export const isSecurityLevel = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 5;

/** The parts a level is made of, in the order Settings lists them (lithe-security's ids). */
export const SECURITY_PARTS = [
  'firewall',
  'allowlist',
  'apparmor',
  'sudo',
  'root',
  'polkit',
  'updates',
  'sysctl',
  'coredumps',
  'core',
  'proc',
  'noexec',
  'lockdown',
  'audit',
  'usb',
  'hardware',
  'mac',
  'dns',
  'discovery',
  'iris',
  'startup',
] as const;

// Level 5's outgoing allowlist: "HOST", "HOST PORT/tcp|udp" or "PORT/tcp|udp", where HOST is
// an address, a network or a domain name (the same patterns as lithe-security's SPEC_RE). A
// domain's last label starts with a letter and it has no ":", so it can't pass for an address.
const IPV4 = String.raw`([0-9]{1,3}\.){3}[0-9]{1,3}(\/[0-9]{1,2})?`;
const IPV6 = String.raw`[0-9a-fA-F]{0,4}:[0-9a-fA-F:.]{1,43}(\/[0-9]{1,3})?`;
const NAME = String.raw`([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+([A-Za-z]{2,63}|[Xx][Nn]--[A-Za-z0-9-]{2,59})`;
const PORT = String.raw`[0-9]{1,5}\/(tcp|udp)`;
export const ALLOW_OUT_RE = new RegExp(`^((${IPV4}|${IPV6}|${NAME})( ${PORT})?|${PORT})$`);
/** The longest entry: a 253-character name and a port. */
export const ALLOW_OUT_MAX = 270;

/** An entry as it is stored: domain names in lower case. */
export function normaliseAllowOut(entry: string): string {
  const [host = '', ...rest] = entry.trim().split(/\s+/);
  return [new RegExp(`^${NAME}$`).test(host) ? host.toLowerCase() : host, ...rest].join(' ');
}

/** How long "Unlock full system access" lasts. */
export const UNLOCK_MINUTES = 15;

/** What each level breaks, shown as warnings next to it. */
export const LEVEL_BADGES: Record<number, readonly string[]> = {
  0: ['inst.level.badge.noProtection'],
  4: ['inst.level.badge.usbApproval', 'inst.level.badge.signedModules', 'inst.level.badge.irisOffline'],
  5: ['inst.level.badge.proton', 'inst.level.badge.usbBlocked', 'inst.level.badge.irisOff', 'inst.level.badge.reboot'],
};
