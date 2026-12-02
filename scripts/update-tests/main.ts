// LitheOS updates: the git side (system/services/litheupdate/repo.ts) against real repositories.
// Run by scripts/test-update.sh (bundled with esbuild, run with node --test).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { branchOf, incomingSince, installRefusal, moveTo, readHistory, sameCommit } from '../../system/services/litheupdate/repo';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'update-git-'));
after(() => rmSync(TMP, { recursive: true, force: true }));

const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
const g = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();

/** A remote with `n` commits on main ("c1" ... "cN"), and a checkout of it. */
function fixture(n: number) {
  const dir = mkdtempSync(path.join(TMP, 'f-'));
  const origin = path.join(dir, 'origin.git');
  const author = path.join(dir, 'author');
  const work = path.join(dir, 'work');
  mkdirSync(author);
  g(dir, 'init', '--bare', '-b', 'main', origin);
  g(author, 'init', '-b', 'main');
  g(author, 'remote', 'add', 'origin', origin);
  const shas: string[] = [];
  const commit = (i: number) => {
    writeFileSync(path.join(author, 'file.txt'), `version ${i}\n`);
    g(author, 'add', '.');
    g(author, 'commit', '-m', `c${i}`);
    shas.push(g(author, 'rev-parse', 'HEAD'));
  };
  for (let i = 1; i <= n; i += 1) commit(i);
  g(author, 'push', 'origin', 'main');
  g(dir, 'clone', origin, work);
  return {
    work,
    shas,
    /** The author makes more commits and pushes them: the remote moves ahead. */
    push(more: number) {
      for (let i = 0; i < more; i += 1) commit(shas.length + 1);
      g(author, 'push', 'origin', 'main');
    },
  };
}
const short = (sha: string) => sha.slice(0, 12);

describe('version history', () => {
  it('lists the remote branch, newest first, with a hash, a title and a date', async () => {
    const f = fixture(3);
    f.push(2);
    g(f.work, 'fetch', 'origin');
    const h = await readHistory(f.work);
    assert.deepEqual(h.map((c) => c.subject), ['c5', 'c4', 'c3', 'c2', 'c1']);
    assert.equal(h[0]!.hash, f.shas[4]);
    assert.equal(h[0]!.short, f.shas[4]!.slice(0, 7));
    assert.ok(!Number.isNaN(new Date(h[0]!.date).getTime()), 'an ISO date');
  });
  it('knows the same commit by a short or a long id', () => {
    assert.equal(sameCommit('abcdef123456', 'abcdef1234567890abcdef1234567890abcdef12'), true);
    assert.equal(sameCommit('abcdef1', 'abcdeg1'), false);
    assert.equal(sameCommit(null, 'abcdef1'), false);
  });
});

describe('is there an update?', () => {
  it('counts what the remote has beyond the INSTALLED build', async () => {
    const f = fixture(2);
    f.push(3);
    g(f.work, 'fetch', 'origin');
    const news = await incomingSince(f.work, short(f.shas[1]!));
    assert.equal(news.ok && news.behind, 3);
    assert.deepEqual(news.ok && news.incoming.map((c) => c.subject), ['c5', 'c4', 'c3']);
    assert.equal(news.ok && news.remoteHead, short(f.shas[4]!));
    const current = await incomingSince(f.work, short(f.shas[4]!));
    assert.equal(current.ok && current.behind, 0, 'the installed commit is the newest: up to date');
    // an installed build that is older than the checkout: the checkout being newer changes nothing
    g(f.work, 'merge', '--ff-only', 'origin/main');
    const older = await incomingSince(f.work, short(f.shas[2]!));
    assert.equal(older.ok && older.behind, 2);
    // no record of the installed commit: compared with the checkout
    const unknown = await incomingSince(f.work, null);
    assert.equal(unknown.ok && unknown.behind, 0);
  });
  it('says so when the branch is not on the remote', async () => {
    const f = fixture(1);
    g(f.work, 'checkout', '-b', 'nowhere');
    assert.deepEqual(await incomingSince(f.work, null), { ok: false, error: 'noUpstream' });
  });
  it('refuses to install when nothing is newer, or the same version again', () => {
    const base = { installed: 'aaaaaaaaaaaa', repoExists: true, checked: true, behind: 0, target: null as string | null };
    assert.equal(installRefusal(base), 'upToDate');
    assert.equal(installRefusal({ ...base, behind: 2 }), null);
    assert.equal(installRefusal({ ...base, behind: 2, checked: false }), 'upToDate', 'a check must have found something');
    assert.equal(installRefusal({ ...base, target: 'aaaaaaaaaaaa1234' }), 'sameVersion');
    assert.equal(installRefusal({ ...base, target: 'bbbbbbbbbbbb' }), null);
    assert.equal(installRefusal({ ...base, target: 'not a commit' }), 'commit');
    assert.equal(installRefusal({ ...base, target: '--upload-pack=x' }), 'commit');
    assert.equal(installRefusal({ ...base, repoExists: false }), null, 'no checkout yet: installing downloads it');
  });
});

describe('moving the checkout (install and roll back)', () => {
  const state = (dir: string) => ({ branch: g(dir, 'symbolic-ref', '--short', '-q', 'HEAD'), head: g(dir, 'rev-parse', 'HEAD') });

  it('updates to the newest commit and stays on the branch', async () => {
    const f = fixture(2);
    f.push(2);
    const r = await moveTo(f.work, null, short(f.shas[1]!));
    assert.deepEqual(r, { ok: true, branch: 'main', commit: short(f.shas[3]!) });
    assert.deepEqual(state(f.work), { branch: 'main', head: f.shas[3] });
  });
  it('rolls back to an older commit on the branch, and updates forward again with a plain fast-forward', async () => {
    const f = fixture(2);
    f.push(3);
    await moveTo(f.work, null, null);
    const back = await moveTo(f.work, f.shas[1]!, short(f.shas[4]!));
    assert.equal(back.ok && back.commit, short(f.shas[1]!));
    assert.deepEqual(state(f.work), { branch: 'main', head: f.shas[1] }, 'attached to main, never a detached HEAD');
    // the next "Install updates" and a plain `git pull` both go forward without failing
    assert.equal(g(f.work, 'pull', '--ff-only').length > 0, true);
    assert.equal(state(f.work).head, f.shas[4]);
    await moveTo(f.work, f.shas[0]!, null);
    const latest = await moveTo(f.work, null, short(f.shas[0]!));
    assert.equal(latest.ok && latest.commit, short(f.shas[4]!));
    assert.deepEqual(state(f.work), { branch: 'main', head: f.shas[4] });
  });
  it('re-attaches the branch when the checkout was left on a detached HEAD', async () => {
    const f = fixture(2);
    f.push(1);
    g(f.work, 'checkout', '--detach', f.shas[0]!);
    assert.equal(await branchOf(f.work), 'main', 'the remote\'s default branch');
    const r = await moveTo(f.work, null, short(f.shas[0]!));
    assert.equal(r.ok && r.commit, short(f.shas[2]!));
    assert.deepEqual(state(f.work), { branch: 'main', head: f.shas[2] });
  });
  it('does not reinstall the newest version when it is the one running', async () => {
    const f = fixture(2);
    const r = await moveTo(f.work, null, short(f.shas[1]!));
    assert.deepEqual(r, { ok: false, error: 'upToDate', message: '' });
  });
  it('only goes to commits of the remote branch’s history', async () => {
    const f = fixture(2);
    // a commit that exists here but was never pushed
    writeFileSync(path.join(f.work, 'other.txt'), 'x');
    g(f.work, 'checkout', '-b', 'side');
    g(f.work, 'add', '.');
    g(f.work, 'commit', '-m', 'side');
    const side = g(f.work, 'rev-parse', 'HEAD');
    g(f.work, 'checkout', 'main');
    assert.deepEqual(await moveTo(f.work, side, null), { ok: false, error: 'commit', message: '' });
    assert.deepEqual(await moveTo(f.work, '0123456789abcdef', null), { ok: false, error: 'commit', message: '' });
    assert.equal(state(f.work).head, f.shas[1], 'nothing moved');
  });
  it('never leaves the user’s own commits behind', async () => {
    const f = fixture(2);
    f.push(1);
    writeFileSync(path.join(f.work, 'mine.txt'), 'x');
    g(f.work, 'add', '.');
    g(f.work, 'commit', '-m', 'mine');
    const mine = g(f.work, 'rev-parse', 'HEAD');
    assert.deepEqual(await moveTo(f.work, null, null), { ok: false, error: 'diverged', message: '' });
    assert.deepEqual(await moveTo(f.work, f.shas[0]!, null), { ok: false, error: 'diverged', message: '' });
    assert.equal(state(f.work).head, mine);
  });
  it('reports an unreachable remote without touching anything', async () => {
    const f = fixture(2);
    g(f.work, 'remote', 'set-url', 'origin', path.join(TMP, 'does-not-exist.git'));
    const r = await moveTo(f.work, null, null);
    assert.equal(!r.ok && r.error, 'fetch');
    assert.equal(state(f.work).head, f.shas[1]);
  });
});
