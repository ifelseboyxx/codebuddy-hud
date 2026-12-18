import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { collectGit } from '../src/collectors/git.ts';
import { createIsolatedGitFixture, GIT_TIMEOUT_MS, NULL_DEVICE, withEnvOverrides } from './lib/git-fixture.ts';

void describe('collectGit host gitconfig and driver neutralization', () => {
  void it('honors core.excludesfile from ~/.gitconfig', (t) => {
    const { root, repo, cacheDir, env: baseEnv, gitIn } = createIsolatedGitFixture(t);
    const fakeHome = path.join(root, 'home');
    const globalIgnore = path.join(fakeHome, '.gitignore_global');
    const globalConfig = path.join(fakeHome, '.gitconfig');
    mkdirSync(fakeHome, { recursive: true });

    writeFileSync(path.join(repo, 'base.txt'), 'base\n');
    gitIn(['add', 'base.txt']);
    gitIn(['commit', '-q', '-m', 'init']);
    writeFileSync(globalIgnore, '.npmrc\n');
    gitIn(['config', '--file', globalConfig, 'core.excludesfile', globalIgnore.replace(/\\/g, '/')]);
    writeFileSync(
      path.join(repo, '.npmrc'),
      'registry=https://example.invalid\n//example.invalid/:_authToken=redacted\n',
    );

    // Positive control: disabled global config reports .npmrc as 1 untracked file (+2 lines).
    const withoutGlobal = withEnvOverrides(
      {
        ...baseEnv,
        HOME: fakeHome,
        USERPROFILE: fakeHome,
        XDG_CONFIG_HOME: path.join(fakeHome, '.config'),
        GIT_CONFIG_GLOBAL: NULL_DEVICE,
        GIT_CONFIG_NOSYSTEM: '1',
      },
      () => collectGit(repo, path.join(cacheDir, 'pos'), 1_000),
    );
    assert.equal(withoutGlobal?.dirty, true);
    assert.equal(withoutGlobal?.changedFiles, 1);
    assert.equal(withoutGlobal?.untracked, 1);
    assert.equal(withoutGlobal?.diffAdded, 2);

    const fromHomeConfig = withEnvOverrides(
      {
        ...baseEnv,
        HOME: fakeHome,
        USERPROFILE: fakeHome,
        XDG_CONFIG_HOME: path.join(fakeHome, '.config'),
        GIT_CONFIG_GLOBAL: undefined,
        GIT_CONFIG_NOSYSTEM: '1',
      },
      () => collectGit(repo, path.join(cacheDir, 'home'), 1_000),
    );
    assert.equal(fromHomeConfig?.dirty, false);
    assert.equal(fromHomeConfig?.changedFiles, 0);
    assert.equal(fromHomeConfig?.diffAdded, 0);
  });

  void it('honors core.excludesfile from explicit GIT_CONFIG_GLOBAL', (t) => {
    const { root, repo, cacheDir, env: baseEnv, gitIn } = createIsolatedGitFixture(t);
    const emptyHome = path.join(root, 'empty-home');
    const globalIgnore = path.join(root, 'explicit-ignore');
    const globalConfig = path.join(root, 'explicit-gitconfig');
    mkdirSync(emptyHome, { recursive: true });

    writeFileSync(path.join(repo, 'base.txt'), 'base\n');
    gitIn(['add', 'base.txt']);
    gitIn(['commit', '-q', '-m', 'init']);
    writeFileSync(globalIgnore, '.npmrc\n');
    gitIn(['config', '--file', globalConfig, 'core.excludesfile', globalIgnore.replace(/\\/g, '/')]);
    writeFileSync(path.join(repo, '.npmrc'), 'line1\nline2\n');

    const withoutGlobal = withEnvOverrides(
      {
        ...baseEnv,
        HOME: emptyHome,
        USERPROFILE: emptyHome,
        XDG_CONFIG_HOME: path.join(emptyHome, '.config'),
        GIT_CONFIG_GLOBAL: NULL_DEVICE,
        GIT_CONFIG_NOSYSTEM: '1',
      },
      () => collectGit(repo, path.join(cacheDir, 'pos'), 1_000),
    );
    assert.equal(withoutGlobal?.changedFiles, 1);

    const fromExplicit = withEnvOverrides(
      {
        ...baseEnv,
        HOME: emptyHome,
        USERPROFILE: emptyHome,
        XDG_CONFIG_HOME: path.join(emptyHome, '.config'),
        GIT_CONFIG_GLOBAL: globalConfig,
        GIT_CONFIG_NOSYSTEM: '1',
      },
      () => collectGit(repo, path.join(cacheDir, 'explicit'), 1_000),
    );
    assert.equal(fromExplicit?.dirty, false);
    assert.equal(fromExplicit?.changedFiles, 0);
  });

  void it('honors core.excludesfile from $XDG_CONFIG_HOME/git/config', (t) => {
    const { root, repo, cacheDir, env: baseEnv, gitIn } = createIsolatedGitFixture(t);
    const emptyHome = path.join(root, 'empty-home');
    const xdgDir = path.join(root, 'xdg');
    const xdgIgnore = path.join(root, 'xdg-ignore');
    mkdirSync(emptyHome, { recursive: true });
    mkdirSync(path.join(xdgDir, 'git'), { recursive: true });

    writeFileSync(path.join(repo, 'base.txt'), 'base\n');
    gitIn(['add', 'base.txt']);
    gitIn(['commit', '-q', '-m', 'init']);
    writeFileSync(xdgIgnore, 'xdg.secret\n');
    gitIn(['config', '--file', path.join(xdgDir, 'git', 'config'), 'core.excludesfile', xdgIgnore.replace(/\\/g, '/')]);
    writeFileSync(path.join(repo, 'xdg.secret'), 'a\nb\n');

    const withoutXdg = withEnvOverrides(
      {
        ...baseEnv,
        HOME: emptyHome,
        USERPROFILE: emptyHome,
        XDG_CONFIG_HOME: xdgDir,
        GIT_CONFIG_GLOBAL: NULL_DEVICE,
        GIT_CONFIG_NOSYSTEM: '1',
      },
      () => collectGit(repo, path.join(cacheDir, 'pos'), 1_000),
    );
    assert.equal(withoutXdg?.changedFiles, 1);

    const fromXdg = withEnvOverrides(
      {
        ...baseEnv,
        HOME: emptyHome,
        USERPROFILE: emptyHome,
        XDG_CONFIG_HOME: xdgDir,
        GIT_CONFIG_GLOBAL: undefined,
        GIT_CONFIG_NOSYSTEM: '1',
      },
      () => collectGit(repo, path.join(cacheDir, 'xdg'), 1_000),
    );
    assert.equal(fromXdg?.dirty, false);
    assert.equal(fromXdg?.changedFiles, 0);
  });

  void it('honors $XDG_CONFIG_HOME/git/ignore fallback', (t) => {
    const { root, repo, cacheDir, env: baseEnv, gitIn } = createIsolatedGitFixture(t);
    const emptyHome = path.join(root, 'empty-home');
    const xdgDir = path.join(root, 'xdg');
    mkdirSync(emptyHome, { recursive: true });
    mkdirSync(path.join(xdgDir, 'git'), { recursive: true });

    writeFileSync(path.join(repo, 'base.txt'), 'base\n');
    gitIn(['add', 'base.txt']);
    gitIn(['commit', '-q', '-m', 'init']);
    writeFileSync(path.join(repo, 'xdg-default.local'), 'line1\nline2\n');

    const withoutIgnore = withEnvOverrides(
      {
        ...baseEnv,
        HOME: emptyHome,
        USERPROFILE: emptyHome,
        XDG_CONFIG_HOME: path.join(emptyHome, '.config'),
        GIT_CONFIG_GLOBAL: NULL_DEVICE,
        GIT_CONFIG_NOSYSTEM: '1',
      },
      () => collectGit(repo, path.join(cacheDir, 'pos'), 1_000),
    );
    assert.equal(withoutIgnore?.changedFiles, 1);
    assert.equal(withoutIgnore?.diffAdded, 2);

    writeFileSync(path.join(xdgDir, 'git', 'ignore'), 'xdg-default.local\n');
    const fromXdgIgnore = withEnvOverrides(
      {
        ...baseEnv,
        HOME: emptyHome,
        USERPROFILE: emptyHome,
        XDG_CONFIG_HOME: xdgDir,
        GIT_CONFIG_GLOBAL: NULL_DEVICE,
        GIT_CONFIG_NOSYSTEM: '1',
      },
      () => collectGit(repo, path.join(cacheDir, 'xdg-ign'), 1_000),
    );
    assert.equal(fromXdgIgnore?.dirty, false);
    assert.equal(fromXdgIgnore?.changedFiles, 0);
  });

  void it('honors core.excludesfile from GIT_CONFIG_SYSTEM', (t) => {
    const { root, repo, cacheDir, env: baseEnv, gitIn } = createIsolatedGitFixture(t);
    const emptyHome = path.join(root, 'empty-home');
    const systemConfig = path.join(root, 'system-gitconfig');
    const systemIgnore = path.join(root, 'system-ignore');
    mkdirSync(emptyHome, { recursive: true });

    writeFileSync(path.join(repo, 'base.txt'), 'base\n');
    gitIn(['add', 'base.txt']);
    gitIn(['commit', '-q', '-m', 'init']);
    writeFileSync(systemIgnore, 'sys.secret\n');
    gitIn(['config', '--file', systemConfig, 'core.excludesfile', systemIgnore.replace(/\\/g, '/')]);
    writeFileSync(path.join(repo, 'sys.secret'), 'c\nd\n');

    const withoutSystem = withEnvOverrides(
      {
        ...baseEnv,
        HOME: emptyHome,
        USERPROFILE: emptyHome,
        XDG_CONFIG_HOME: path.join(emptyHome, '.config'),
        GIT_CONFIG_GLOBAL: NULL_DEVICE,
        GIT_CONFIG_SYSTEM: systemConfig,
        GIT_CONFIG_NOSYSTEM: '1',
      },
      () => collectGit(repo, path.join(cacheDir, 'pos'), 1_000),
    );
    assert.equal(withoutSystem?.changedFiles, 1);
    assert.equal(withoutSystem?.diffAdded, 2);

    const fromSystem = withEnvOverrides(
      {
        ...baseEnv,
        HOME: emptyHome,
        USERPROFILE: emptyHome,
        XDG_CONFIG_HOME: path.join(emptyHome, '.config'),
        GIT_CONFIG_GLOBAL: NULL_DEVICE,
        GIT_CONFIG_SYSTEM: systemConfig,
        GIT_CONFIG_NOSYSTEM: undefined,
      },
      () => collectGit(repo, path.join(cacheDir, 'sys'), 1_000),
    );
    assert.equal(fromSystem?.dirty, false);
    assert.equal(fromSystem?.changedFiles, 0);
  });

  void it('neutralizes global filter commands with required=true without dropping diff counts', (t) => {
    const { root, repo, cacheDir, env: baseEnv, gitIn } = createIsolatedGitFixture(t);
    const fakeHome = path.join(root, 'home');
    const globalConfig = path.join(fakeHome, '.gitconfig');
    const liveMarker = path.join(root, 'live-filter-ran');
    const blockedMarker = path.join(root, 'blocked-filter-ran');
    mkdirSync(fakeHome, { recursive: true });

    writeFileSync(path.join(repo, '.gitattributes'), '*.txt filter=reqfilt\n');
    writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    gitIn(['add', '.gitattributes', 'a.txt']);
    gitIn(['commit', '-q', '-m', 'init']);
    writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\n');

    // Positive control: prove the global filter actually executes under un-neutralized git.
    const liveConfig = path.join(root, 'live-gitconfig');
    gitIn([
      'config',
      '--file',
      liveConfig,
      'filter.reqfilt.clean',
      `sh -c "touch '${liveMarker.replace(/\\/g, '/')}' && cat"`,
    ]);
    execFileSync('git', ['diff', '--numstat', 'HEAD', '--'], {
      cwd: repo,
      timeout: GIT_TIMEOUT_MS,
      env: {
        ...process.env,
        ...baseEnv,
        HOME: fakeHome,
        USERPROFILE: fakeHome,
        XDG_CONFIG_HOME: path.join(fakeHome, '.config'),
        GIT_CONFIG_GLOBAL: liveConfig,
        GIT_CONFIG_NOSYSTEM: '1',
      },
    });
    assert.equal(existsSync(liveMarker), true);

    gitIn([
      'config',
      '--file',
      globalConfig,
      'filter.reqfilt.clean',
      `sh -c "touch '${blockedMarker.replace(/\\/g, '/')}' && cat"`,
    ]);
    gitIn(['config', '--file', globalConfig, 'filter.reqfilt.required', 'true']);

    const info = withEnvOverrides(
      {
        ...baseEnv,
        HOME: fakeHome,
        USERPROFILE: fakeHome,
        XDG_CONFIG_HOME: path.join(fakeHome, '.config'),
        GIT_CONFIG_GLOBAL: undefined,
        GIT_CONFIG_NOSYSTEM: '1',
      },
      () => collectGit(repo, path.join(cacheDir, 'filtered'), 1_000),
    );
    assert.equal(info?.changedFiles, 1);
    assert.equal(info?.diffAdded, 1);
    assert.equal(existsSync(blockedMarker), false);
  });

  void it('ignores global color.diff=always when counting tracked diff lines', (t) => {
    const { root, repo, cacheDir, env: baseEnv, gitIn } = createIsolatedGitFixture(t);
    const fakeHome = path.join(root, 'home');
    mkdirSync(fakeHome, { recursive: true });

    writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    gitIn(['add', 'a.txt']);
    gitIn(['commit', '-q', '-m', 'init']);
    writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\n');
    gitIn(['config', '--file', path.join(fakeHome, '.gitconfig'), 'color.diff', 'always']);

    const info = withEnvOverrides(
      {
        ...baseEnv,
        HOME: fakeHome,
        USERPROFILE: fakeHome,
        XDG_CONFIG_HOME: path.join(fakeHome, '.config'),
        GIT_CONFIG_GLOBAL: undefined,
        GIT_CONFIG_NOSYSTEM: '1',
      },
      () => collectGit(repo, path.join(cacheDir, 'color'), 1_000),
    );
    assert.equal(info?.changedFiles, 1);
    assert.equal(info?.diffAdded, 1);
  });

  void it('deduplicates driver keys up to the 256-entry cap and fails closed at 257 entries', (t) => {
    const { root, repo, cacheDir, env: baseEnv, gitIn } = createIsolatedGitFixture(t);
    const fakeHome = path.join(root, 'home');
    mkdirSync(fakeHome, { recursive: true });
    writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    gitIn(['add', 'a.txt']);
    gitIn(['commit', '-q', '-m', 'init']);
    writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\n');
    const env = {
      ...baseEnv,
      HOME: fakeHome,
      USERPROFILE: fakeHome,
      XDG_CONFIG_HOME: path.join(fakeHome, '.config'),
      GIT_CONFIG_GLOBAL: NULL_DEVICE,
      GIT_CONFIG_NOSYSTEM: '1',
    };

    const atCap = `${Array.from({ length: 128 }, (_, i) => `[filter "f${String(i)}"]\n\tclean = cat\n`).join('')}[filter "f0"]\n\tclean = cat\n`;
    appendFileSync(path.join(repo, '.git', 'config'), `\n${atCap}`, 'utf8');
    const pass256 = withEnvOverrides(env, () => collectGit(repo, path.join(cacheDir, 'cap256'), 1_000));
    assert.equal(pass256?.changedFiles, 1);
    assert.equal(pass256?.diffAdded, 1);

    appendFileSync(path.join(repo, '.git', 'config'), '[diff "d0"]\n\tcommand = cat\n', 'utf8');
    assert.equal(
      withEnvOverrides(env, () => collectGit(repo, path.join(cacheDir, 'cap257'), 1_000)),
      null,
    );
  });
});
