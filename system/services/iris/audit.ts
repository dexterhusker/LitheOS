import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import type { IrisAudit, IrisAuditEntry } from '../../../shared/iris';

/**
 * The action ledger: one JSON line per thing Iris did, was refused or was declined. Each line
 * holds a hash of itself and of the line before, so editing or removing a line shows. It is a
 * file of the user's own: tamper-evident, not tamper-proof (Iris's own file tools refuse to
 * touch it).
 */

const MAX_BYTES = 2 * 1024 * 1024;

type Line = IrisAuditEntry & { prev: string; hash: string };

const hashOf = (e: IrisAuditEntry, prev: string) =>
  createHash('sha256')
    // the source and the policy are covered when there are (older lines keep their hash)
    .update(JSON.stringify([prev, e.time, e.engine, e.action, e.target, e.approval, e.result, e.level, ...(e.source ? [e.source] : []), ...(e.policy ? [e.policy] : [])]))
    .digest('hex');

const readLines = (file: string): string[] => {
  try {
    return readFileSync(file, 'utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  }
};

const parse = (text: string): Line | null => {
  try {
    return JSON.parse(text) as Line;
  } catch {
    return null;
  }
};

export class AuditLedger {
  private last: string | null = null;

  constructor(readonly file: string) {}

  add(entry: Omit<IrisAuditEntry, 'time'>): void {
    const e: IrisAuditEntry = { time: new Date().toISOString(), ...entry, target: entry.target.replace(/\s+/g, ' ').slice(0, 500) };
    try {
      mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      this.last ??= parse(readLines(this.file).at(-1) ?? '')?.hash ?? '';
      // a full file moves aside; the new one carries on the same chain
      if (this.size() > MAX_BYTES) renameSync(this.file, `${this.file}.1`);
      const line: Line = { ...e, prev: this.last, hash: hashOf(e, this.last) };
      appendFileSync(this.file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
      this.last = line.hash;
    } catch (err) {
      console.error('[iris] cannot write the activity log:', (err as Error).message);
    }
  }

  private size(): number {
    try {
      return statSync(this.file).size;
    } catch {
      return 0;
    }
  }

  /** The newest entries first. */
  read(limit = 50): IrisAudit {
    const lines = readLines(this.file).map(parse);
    let intact = true;
    lines.forEach((l, i) => {
      if (!l || l.hash !== hashOf(l, l.prev) || (i > 0 && l.prev !== lines[i - 1]?.hash)) intact = false;
    });
    const entries = lines
      .filter((l): l is Line => !!l)
      .slice(-limit)
      .reverse()
      .map(({ prev: _prev, hash: _hash, ...e }) => e);
    return { entries, intact };
  }
}
