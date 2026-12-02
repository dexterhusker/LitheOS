import type { SecurityPart, SecurityState } from '../../../shared/ipc';
import { ALLOW_OUT_RE, isSecurityLevel } from '../../../shared/security';

/** Reading what lithe-security wrote (/var/lib/lithe/security-status.json). */

export const EMPTY_SECURITY: SecurityState = {
  level: null,
  saved: null,
  pending: null,
  rebootRequired: false,
  parts: [],
  camera: true,
  usbAsk: false,
  usbGuard: false,
  blockedUsb: [],
  unlockedUntil: 0,
  allowOut: [],
  allowResolved: {},
  live: false,
  restricted: false,
  busy: false,
};

const STATES: SecurityPart['state'][] = ['ok', 'off', 'reboot', 'unavailable', 'failed', 'later'];
const level = (v: unknown): number | null => (isSecurityLevel(v) ? v : null);

export interface StatusContext {
  /** The level the computer is set to (the level file, or edition.json on a fresh install). */
  saved: number | null;
  /** This start's id: "restart needed" and the temporary unlock end with it. */
  bootId: string;
  live: boolean;
  now: number;
}

function resolved(v: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!v || typeof v !== 'object') return out;
  for (const [entry, list] of Object.entries(v as Record<string, unknown>)) {
    if (ALLOW_OUT_RE.test(entry) && Array.isArray(list)) out[entry] = list.filter((a): a is string => typeof a === 'string');
  }
  return out;
}

export function parseStatus(text: string | null, ctx: StatusContext): SecurityState {
  let j: Record<string, unknown> = {};
  try {
    const v = text ? (JSON.parse(text) as unknown) : null;
    if (v && typeof v === 'object') j = v as Record<string, unknown>;
  } catch {
    // unreadable: as if nothing had been applied
  }
  const parts: SecurityPart[] = (Array.isArray(j.parts) ? (j.parts as Record<string, unknown>[]) : [])
    .filter((p) => !!p && typeof p.id === 'string' && STATES.includes(p.state as SecurityPart['state']))
    .map((p) => ({ id: p.id as string, state: p.state as SecurityPart['state'], why: typeof p.why === 'string' ? p.why : null }));
  const active = level(j.level);
  const pending = level(j.pending);
  const sameBoot = j.bootId === ctx.bootId;
  const until = typeof j.unlockedUntil === 'number' ? j.unlockedUntil * 1000 : 0;
  const unlockedUntil = sameBoot && until > ctx.now ? until : 0;
  const is = (id: string, why: string) => parts.some((p) => p.id === id && p.state === 'ok' && p.why === why);
  return {
    ...EMPTY_SECURITY,
    level: active,
    saved: ctx.saved ?? active,
    pending,
    // after the restart that was asked for, an old report no longer asks
    rebootRequired: j.rebootRequired === true && sameBoot,
    parts,
    camera: j.camera !== false && active !== 5,
    usbAsk: j.usbGuard === true,
    usbGuard: is('usb', 'ask'),
    unlockedUntil,
    allowOut: Array.isArray(j.allowOut) ? j.allowOut.filter((s): s is string => typeof s === 'string' && ALLOW_OUT_RE.test(s)) : [],
    allowResolved: resolved(j.allowResolved),
    live: ctx.live,
    restricted: is('sudo', 'restricted') && !unlockedUntil,
  };
}

/** USBGuard describes a device as a rule: allow id 0781:5567 serial "…" name "Cruzer" … */
export function usbName(rule: string): string {
  const name = /\bname "((?:[^"\\]|\\.)*)"/.exec(rule)?.[1]?.replace(/\\(.)/g, '$1').trim();
  const id = /\bid ([0-9a-f]{4}:[0-9a-f]{4})\b/i.exec(rule)?.[1];
  // the name comes from the device itself: no control characters, not too long
  const clean = (name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 60);
  return clean ? (id ? `${clean} (${id})` : clean) : (id ?? 'USB');
}
