import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { collectGit } from '../src/collectors/git.ts';
import { cacheKey } from '../src/platform/cache-key.ts';
import { createIsolatedGitFixture, withEnvOverrides } from './lib/git-fixture.ts';

void describe('collectGit against live repositories', () => {
  void it('counts staged line additions on an unborn branch with no HEAD commit', (t) => {
    const { repo, cacheDir, env, gitIn } = createIsolatedGitFixture(t);
    writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\nthree\n');
    gitIn(['add', 'a.txt']);
    const info = withEnvOverrides(env, () => collectGit(repo, cacheDir, 1_000));
    assert.equal(info?.branch, 'main');
    assert.equal(info?.staged, 1);
    assert.equal(info?.diffAdded, 3);
    assert.equal(info?.diffDeleted, 0);
  });

  void it('diffs the working tree against the empty tree on an unborn branch', (t) => {
    const { repo, cacheDir, env, gitIn } = createIsolatedGitFixture(t);
    writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\n');
    gitIn(['add', 'a.txt']);
    writeFileSync(path.join(repo, 'a.txt'), 'one\n2\nthree\n');
    const info = withEnvOverrides(env, () => collectGit(repo, cacheDir, 1_000));
    assert.equal(info?.diffAdded, 3);
    assert.equal(info?.diffDeleted, 0);
  });

  void it('diffs tracked changes against HEAD and counts untracked text files including nested dirs and sub-cwds', (t) => {
    const { repo, cacheDir, env, gitIn } = createIsolatedGitFixture(t);
    writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\n');
    gitIn(['add', 'a.txt']);
    gitIn(['commit', '-q', '-m', 'init']);
    writeFileSync(path.join(repo, 'a.txt'), 'one\n2\n');
    gitIn(['add', 'a.txt']);
    writeFileSync(path.join(repo, 'a.txt'), 'one\n2\n3\n');
    mkdirSync(path.join(repo, 'nested'));
    writeFileSync(path.join(repo, 'nested', 'new.txt'), 'x\ny\n');
    writeFileSync(path.join(repo, 'nested', 'bin.dat'), Buffer.from([0, 1, 2]));
    const info = withEnvOverrides(env, () => collectGit(path.join(repo, 'nested'), cacheDir, 1_000));
    assert.equal(info?.changedFiles, 3);
    assert.equal(info?.staged, 1);
    assert.equal(info?.modified, 1);
    assert.equal(info?.untracked, 2);
    assert.equal(info?.diffAdded, 4);
    assert.equal(info?.diffDeleted, 1);
  });

  void it('counts intent-to-add (.A) tracked files and invalidates pre-upgrade disk cache missing changedFiles', (t) => {
    const { repo, cacheDir, env, gitIn } = createIsolatedGitFixture(t);
    writeFileSync(path.join(repo, 'base.txt'), 'base\n');
    gitIn(['add', 'base.txt']);
    gitIn(['commit', '-q', '-m', 'init']);
    writeFileSync(path.join(repo, 'intent.txt'), 'line1\nline2\n');
    gitIn(['add', '-N', 'intent.txt']);

    mkdirSync(cacheDir, { recursive: true });
    const cacheFile = path.join(cacheDir, `git-${cacheKey(path.resolve(repo))}.json`);
    writeFileSync(cacheFile, JSON.stringify({ atMs: 1_000, info: { branch: 'main', dirty: true } }));

    const info = withEnvOverrides(env, () => collectGit(repo, cacheDir, 1_500));
    assert.equal(info?.branch, 'main');
    assert.equal(info?.changedFiles, 1);
    assert.equal(info?.diffAdded, 2);
  });

  void it('neutralizes repo-configured core.fsmonitor and filter.*.clean commands', (t) => {
    const { repo, cacheDir, env, gitIn } = createIsolatedGitFixture(t);
    writeFileSync(path.join(repo, '.gitattributes'), '*.txt filter=evil\n');
    writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    gitIn(['add', '.gitattributes', 'a.txt']);
    gitIn(['commit', '-q', '-m', 'init']);

    // Positive control: baseline collection succeeds before configuring traps.
    assert.equal(withEnvOverrides(env, () => collectGit(repo, cacheDir, 1_000))?.branch, 'main');

    const fsmonitorMarker = path.join(cacheDir, 'fsmonitor-ran');
    const filterMarker = path.join(cacheDir, 'filter-ran');
    gitIn(['config', 'core.fsmonitor', `touch "${fsmonitorMarker}"`]);
    gitIn(['config', 'filter.evil.clean', `sh -c "touch '${filterMarker}'; cat"`]);
    writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\n');

    const info = withEnvOverrides(env, () => collectGit(repo, cacheDir, 10_000));
    assert.equal(info?.changedFiles, 1);
    assert.equal(info?.diffAdded, 1);
    assert.equal(existsSync(fsmonitorMarker), false);
    assert.equal(existsSync(filterMarker), false);
  });
});
