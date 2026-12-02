import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { isEntityKind, isGraphApp, type EntityKind, type GraphApp, type GraphEntity, type GraphHit, type GraphQuery } from '../../../shared/graph';

/**
 * The Personal Graph: one local SQLite file with an FTS5 index (~/.local/share/lithe/
 * personal-graph.db). Apps write a small record when something is saved; Iris reads them
 * back in a few milliseconds on the processor, before any model is loaded (no daemon, no
 * background indexing, no video memory). Electron-free: scripts/test-iris.sh drives it.
 *
 * Every app owns its own namespace (`app`): a record is addressed by (app, kind, id), and
 * switching an app off clears only its records.
 */

const MAX_BODY = 256 * 1024;
const MAX_TITLE = 500;
const MAX_META = 4096;

interface Row {
  app: string;
  kind: string;
  id: string;
  title: string;
  body: string;
  path: string | null;
  meta: string | null;
  updated: number;
}

const toEntity = (r: Row): GraphEntity => ({
  id: r.id,
  app: r.app as GraphApp,
  kind: r.kind as EntityKind,
  title: r.title,
  body: r.body,
  ...(r.path ? { path: r.path } : {}),
  ...(r.meta ? { meta: JSON.parse(r.meta) as GraphEntity['meta'] } : {}),
  updated: r.updated,
});

/** A user's words as an FTS5 query: every word a quoted prefix term, so nothing typed can be read as syntax. */
export function ftsQuery(text: string, mode: 'and' | 'or' = 'and'): string | null {
  const words = text
    .normalize('NFKC')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 0)
    .slice(0, 12);
  if (!words.length) return null;
  return words.map((w) => `"${w}"*`).join(mode === 'and' ? ' ' : ' OR ');
}

export class PersonalGraph {
  private db: DatabaseSync;
  private stmts = new Map<string, StatementSync>();

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    if (file !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS entities (
        app TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
        title TEXT NOT NULL, body TEXT NOT NULL, path TEXT, meta TEXT, updated INTEGER NOT NULL,
        PRIMARY KEY (app, kind, id)
      );
      CREATE INDEX IF NOT EXISTS entities_updated ON entities (app, updated DESC);
      CREATE VIRTUAL TABLE IF NOT EXISTS entities_fts USING fts5(
        title, body, app UNINDEXED, kind UNINDEXED, id UNINDEXED,
        tokenize = 'unicode61 remove_diacritics 2'
      );
    `);
  }

  private q(sql: string): StatementSync {
    let s = this.stmts.get(sql);
    if (!s) this.stmts.set(sql, (s = this.db.prepare(sql)));
    return s;
  }

  /** Adds or replaces a record. False when it isn't a valid one. */
  upsert(e: GraphEntity): boolean {
    if (!isGraphApp(e.app) || !isEntityKind(e.kind) || typeof e.id !== 'string' || !e.id || e.id.length > 4096) return false;
    if (typeof e.title !== 'string' || typeof e.body !== 'string' || e.title.length > MAX_TITLE || e.body.length > MAX_BODY) return false;
    const meta = e.meta ? JSON.stringify(e.meta) : null;
    if (meta && meta.length > MAX_META) return false;
    const updated = Number.isFinite(e.updated) ? Math.round(e.updated) : Date.now();
    this.db.exec('BEGIN');
    try {
      this.q('DELETE FROM entities_fts WHERE app = ? AND kind = ? AND id = ?').run(e.app, e.kind, e.id);
      this.q('INSERT OR REPLACE INTO entities (app, kind, id, title, body, path, meta, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(e.app, e.kind, e.id, e.title, e.body, e.path ?? null, meta, updated);
      this.q('INSERT INTO entities_fts (title, body, app, kind, id) VALUES (?, ?, ?, ?, ?)').run(e.title, e.body, e.app, e.kind, e.id);
      this.db.exec('COMMIT');
      return true;
    } catch (err) {
      this.db.exec('ROLLBACK');
      console.error('[graph] cannot write a record:', (err as Error).message);
      return false;
    }
  }

  remove(app: GraphApp, kind: EntityKind, id: string): void {
    this.q('DELETE FROM entities_fts WHERE app = ? AND kind = ? AND id = ?').run(app, kind, id);
    this.q('DELETE FROM entities WHERE app = ? AND kind = ? AND id = ?').run(app, kind, id);
  }

  /** Every record of one app (the app was uninstalled with its data, or switched off). */
  clearApp(app: GraphApp): void {
    this.q('DELETE FROM entities_fts WHERE app = ?').run(app);
    this.q('DELETE FROM entities WHERE app = ?').run(app);
  }

  get(app: GraphApp, kind: EntityKind, id: string): GraphEntity | null {
    const r = this.q('SELECT * FROM entities WHERE app = ? AND kind = ? AND id = ?').get(app, kind, id) as unknown as Row | undefined;
    return r ? toEntity(r) : null;
  }

  /** The records of one app (newest first), without searching. */
  list(app: GraphApp, kind?: EntityKind, limit = 50): GraphEntity[] {
    const n = Math.max(1, Math.min(500, Math.floor(limit)));
    const rows = (kind
      ? this.q('SELECT * FROM entities WHERE app = ? AND kind = ? ORDER BY updated DESC LIMIT ?').all(app, kind, n)
      : this.q('SELECT * FROM entities WHERE app = ? ORDER BY updated DESC LIMIT ?').all(app, n)) as unknown as Row[];
    return rows.map(toEntity);
  }

  count(app?: GraphApp): number {
    const r = (app ? this.q('SELECT COUNT(*) AS n FROM entities WHERE app = ?').get(app) : this.q('SELECT COUNT(*) AS n FROM entities').get()) as unknown as { n: number };
    return r.n;
  }

  /**
   * Full-text search, best matches first. Every word must match (as a prefix); when nothing
   * does, any word will do. Empty words: the newest records.
   */
  search(query: GraphQuery): GraphHit[] {
    const limit = Math.max(1, Math.min(100, Math.floor(query.limit ?? 10)));
    const fts = ftsQuery(query.text);
    if (!fts) {
      const rows = (query.app
        ? this.q('SELECT * FROM entities WHERE app = ? ORDER BY updated DESC LIMIT ?').all(query.app, limit)
        : this.q('SELECT * FROM entities ORDER BY updated DESC LIMIT ?').all(limit)) as unknown as Row[];
      return rows.map((r) => ({ entity: toEntity(r), snippet: r.body.slice(0, 120).replace(/\s+/g, ' ') }));
    }
    const run = (match: string): GraphHit[] => {
      const where = ['entities_fts MATCH ?'];
      const args: (string | number)[] = [match];
      if (query.app) {
        where.push('f.app = ?');
        args.push(query.app);
      }
      if (query.kind) {
        where.push('f.kind = ?');
        args.push(query.kind);
      }
      args.push(limit);
      const rows = this.db
        .prepare(
          `SELECT e.*, snippet(entities_fts, 1, '«', '»', '…', 14) AS snip, bm25(entities_fts, 4.0, 1.0) AS rank
           FROM entities_fts f JOIN entities e ON e.app = f.app AND e.kind = f.kind AND e.id = f.id
           WHERE ${where.join(' AND ')} ORDER BY rank LIMIT ?`
        )
        .all(...args) as unknown as (Row & { snip: string })[];
      return rows.map((r) => ({ entity: toEntity(r), snippet: r.snip.replace(/\s+/g, ' ') }));
    };
    const strict = run(fts);
    if (strict.length) return strict;
    const loose = ftsQuery(query.text, 'or');
    return loose && loose !== fts ? run(loose) : [];
  }

  close(): void {
    this.stmts.clear();
    try {
      this.db.close();
    } catch {
      // already closed
    }
  }
}
