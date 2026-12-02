// What Settings' search can find, read from the pages' SEARCH lists, for Iris Pulse (the
// system process can't import React pages). The lists stay the only copy: they are literals,
// and a line this can't read fails the build.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = 'apps/settings/pages';
const ENTRY = /\{ page: '([a-z-]+)'(?:, anchor: '([a-z0-9-]+)')?, label: '([\w.-]+)'(?:, desc: '([\w.-]+)')?(?:, kw: '([\w.-]+)')? \}/g;

export function settingsPanels() {
  const out = [];
  for (const dir of readdirSync(ROOT, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    for (const file of readdirSync(path.join(ROOT, dir.name)).filter((f) => f.endsWith('.tsx'))) {
      const source = readFileSync(path.join(ROOT, dir.name, file), 'utf8');
      for (const block of source.matchAll(/export const SEARCH: SearchEntry\[\] = \[([\s\S]*?)\];/g)) {
        const found = [...block[1].matchAll(ENTRY)];
        const wanted = block[1].match(/\bpage:/g)?.length ?? 0;
        if (found.length !== wanted) throw new Error(`${dir.name}/${file}: ${wanted - found.length} SEARCH entries are not written as plain literals`);
        for (const [, page, anchor, label, , kw] of found) out.push({ page, ...(anchor ? { anchor } : {}), label, ...(kw ? { kw } : {}) });
      }
    }
  }
  return out;
}
