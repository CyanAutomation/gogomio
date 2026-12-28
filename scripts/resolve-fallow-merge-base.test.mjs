import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

test('merge-base resolver accepts one full SHA and rejects invalid, missing, and ambiguous targets', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fallow-merge-base-'));
  const resolver = fileURLToPath(new URL('./resolve-fallow-merge-base.sh', import.meta.url));
  const git = (...args) => execFileSync('git', args, {
    cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  const commit = (file, value, message) => {
    writeFileSync(join(dir, file), value);
    git('add', file);
    git('commit', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  const run = target => spawnSync('bash', [resolver, target], { cwd: dir, encoding: 'utf8' });

  try {
    git('init', '-q');
    git('config', 'user.email', 'test@example.test');
    git('config', 'user.name', 'Fallow merge-base fixture');
    const base = commit('base.txt', 'base\n', 'base');
    git('checkout', '-b', 'left');
    const left = commit('left.txt', 'left\n', 'left');
    git('checkout', '-b', 'right', base);
    commit('right.txt', 'right\n', 'right');

    git('checkout', 'left');
    git('merge', '--no-ff', 'right', '-m', 'merge right');
    const leftMerge = git('rev-parse', 'HEAD');
    git('checkout', 'right');
    git('merge', '--no-ff', left, '-m', 'merge left');
    const rightMerge = git('rev-parse', 'HEAD');
    git('checkout', '--detach', leftMerge);

    const ambiguous = run(rightMerge);
    assert.equal(ambiguous.status, 2);
    assert.equal(ambiguous.stdout, '');
    assert.match(ambiguous.stderr, /exactly one unique merge base; found 2 best merge bases/);

    const unique = run(base);
    assert.equal(unique.status, 0, unique.stderr);
    assert.equal(unique.stdout.trim(), base);

    const invalid = run('not-a-full-sha');
    assert.equal(invalid.status, 2);
    assert.match(invalid.stderr, /full 40-character PR base SHA/);
    const missing = run('c'.repeat(40));
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /could not resolve the PR base SHA to a commit/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
