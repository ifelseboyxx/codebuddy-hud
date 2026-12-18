import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { createTempDirTracker, REPO_ROOT, writeJson } from './helpers.ts';

const tracker = createTempDirTracker();
let home: string;
let env: NodeJS.ProcessEnv;
let entry: string;

function invoke(profile: string, ...args: string[]) {
  return spawnSync(process.execPath, [entry, ...args], {
    env: { ...env, CODEBUDDY_CONFIG_DIR: path.join(home, profile) },
    cwd: home,
    encoding: 'utf8',
    timeout: 10_000,
  });
}

function cli(profile: string, ...args: string[]): string {
  const result = invoke(profile, ...args);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function settings(profile: string): string {
  return path.join(home, profile, 'settings.json');
}

function original(profile: string) {
  return { model: 'kept', statusLine: { type: 'command', command: profile } };
}

void describe('installed CLI wiring', () => {
  beforeEach(() => {
    home = fs.realpathSync(tracker.makeTempDir('wiring-'));
    env = {
      PATH: process.env.PATH,
      HOME: home,
      USERPROFILE: home,
      XDG_CACHE_HOME: path.join(home, 'cache'),
      XDG_CONFIG_HOME: path.join(home, 'config'),
    };
    entry = path.join(REPO_ROOT, 'dist/cli.mjs');
  });
  afterEach(() => tracker.cleanup());

  void it('restores each profile even after another profile purges shared caches', () => {
    for (const profile of ['work', 'personal']) {
      writeJson(settings(profile), original(profile));
      assert.match(cli(profile, 'wire'), /wired/);
    }
    for (const profile of ['work', 'personal']) {
      assert.match(cli(profile, 'unwire', '--purge'), /restored/);
      assert.deepEqual(JSON.parse(fs.readFileSync(settings(profile), 'utf8')), original(profile));
    }
  });

  void it('recognizes a renamed installation and keeps the original backup across repeated setup', () => {
    const dist = path.join(home, 'custom', 'dist');
    fs.cpSync(path.join(REPO_ROOT, 'dist'), dist, { recursive: true });
    entry = path.join(dist, 'cli.mjs');
    writeJson(settings('work'), original('work'));
    assert.match(cli('work', 'wire'), /wired/);
    assert.match(cli('work', 'status'), /this install/);
    assert.match(cli('work', 'wire'), /unchanged/);
    assert.match(cli('work', 'unwire'), /restored/);
    assert.deepEqual(JSON.parse(fs.readFileSync(settings('work'), 'utf8')), original('work'));
  });

  void it('keeps user configuration and unknown files when the XDG roots coincide', () => {
    env.XDG_CONFIG_HOME = env.XDG_CACHE_HOME;
    cli('work', 'configure', 'zen');
    const dir = path.join(home, 'cache', 'codebuddy-hud');
    writeJson(path.join(dir, 'notes.json'), {});
    cli('work', 'wire');
    cli('work', 'unwire');
    assert.match(cli('work', 'configure', '--show'), /"preset": "zen"/);
    cli('work', 'unwire', '--purge');
    assert.equal(fs.existsSync(path.join(dir, 'config.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'notes.json')), true);
  });

  void it('refuses a linked cache before touching settings or the backup', () => {
    writeJson(settings('work'), original('work'));
    assert.match(cli('work', 'wire'), /wired/);
    const before = fs.readFileSync(settings('work'));
    const cache = path.join(home, 'cache', 'codebuddy-hud');
    const target = path.join(home, 'other');
    fs.mkdirSync(cache, { recursive: true });
    fs.renameSync(cache, target);
    fs.symlinkSync(target, cache, 'junction');
    assert.equal(invoke('work', 'unwire').status, 1);
    assert.deepEqual(fs.readFileSync(settings('work')), before);
    fs.unlinkSync(cache);
    fs.renameSync(target, cache);
    assert.match(cli('work', 'unwire'), /restored/);
  });

  void it('refuses overlap with the host before changing settings, cache or config', () => {
    assert.match(cli('work', 'wire'), /wired/);
    assert.match(cli('work', 'unwire', '--purge'), /removed/);
    for (const root of ['cache', 'config']) {
      const profile = path.join(root, 'codebuddy-hud');
      const file = path.join(home, profile, 'git-1234567890abcdef.json');
      writeJson(file, {});
      assert.equal(invoke(profile, 'wire').status, 1);
      assert.equal(invoke(profile, 'unwire', '--purge').status, 1);
      assert.equal(fs.existsSync(settings(profile)), false);
      assert.equal(fs.existsSync(file), true);
    }
    assert.equal(invoke('config', 'configure', 'zen').status, 1);
  });

  void it('preserves a legacy backup until the user identifies its owner', () => {
    assert.match(cli('clean', 'wire'), /wired/);
    assert.match(cli('clean', 'unwire', '--purge'), /removed/);
    const backup = path.join(home, 'cache/codebuddy-hud/statusline-backup.json');
    writeJson(backup, original('old'));
    assert.match(invoke('work', 'wire').stderr, /old backup/);
    assert.equal(invoke('work', 'unwire', '--purge').status, 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(backup, 'utf8')), original('old'));
    assert.equal(fs.existsSync(settings('work')), false);
  });

  void it('leaves linked settings intact', { skip: process.platform === 'win32' }, () => {
    writeJson(settings('work'), original('work'));
    assert.match(cli('work', 'wire'), /wired/);
    assert.match(cli('work', 'unwire'), /restored/);
    fs.mkdirSync(path.join(home, 'alias'));
    fs.symlinkSync(settings('work'), settings('alias'));
    assert.equal(invoke('alias', 'wire').status, 1);
    assert.equal(fs.lstatSync(settings('alias')).isSymbolicLink(), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(settings('work'), 'utf8')), original('work'));
  });

  void it('restricts only Hud Home during setup', { skip: process.platform === 'win32' }, () => {
    writeJson(settings('work'), original('work'));
    const host = path.dirname(settings('work'));
    const config = path.join(home, 'config', 'codebuddy-hud');
    fs.mkdirSync(config, { recursive: true });
    fs.chmodSync(host, 0o750);
    fs.chmodSync(config, 0o755);
    assert.match(cli('work', 'wire'), /wired/);
    assert.equal(fs.statSync(host).mode & 0o777, 0o750);
    assert.equal(fs.statSync(config).mode & 0o777, 0o700);
  });

  void it('restores a manually detached statusLine after reinstallation', () => {
    writeJson(settings('work'), original('work'));
    assert.match(cli('work', 'wire'), /wired/);
    writeJson(settings('work'), { model: 'kept' });
    assert.match(cli('work', 'unwire', '--purge'), /restore-pending/);
    assert.match(cli('work', 'status'), /wire followed by unwire/);
    assert.match(cli('work', 'wire'), /wired/);
    assert.match(cli('work', 'unwire'), /restored/);
    assert.deepEqual(JSON.parse(fs.readFileSync(settings('work'), 'utf8')), original('work'));
  });

  void it('refuses to overwrite null config even on reset', () => {
    cli('work', 'configure', 'zen');
    const file = path.join(home, 'config/codebuddy-hud/config.json');
    fs.writeFileSync(file, 'null');
    assert.equal(invoke('work', 'configure', '--reset').status, 1);
    assert.equal(fs.readFileSync(file, 'utf8'), 'null');
  });

  void it('only wires on an explicit invocation with no extra arguments', () => {
    assert.match(cli('work', 'wire', '--help'), /Usage/);
    assert.equal(invoke('work', 'wire', '--dry-run').status, 1);
    assert.equal(fs.existsSync(settings('work')), false);
    assert.match(cli('work', 'wire'), /wired/);
  });
});
