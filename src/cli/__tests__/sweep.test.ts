import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { type HudHome, sweepHudHome } from '../sweep.ts';

const BACKUP = 'statusline-backup.json';

let root: string;
let home: HudHome;
let cacheDir: string;
let configDir: string;

function seed(): void {
  fs.mkdirSync(path.join(cacheDir, 'frames'), { recursive: true });
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, 'config.json'), '{}');
}

/** A directory outside Hud Home whose files must survive any sweep. */
function seedTarget(): string {
  const target = path.join(root, 'elsewhere');
  fs.mkdirSync(path.join(target, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(target, 'sub', 'keep.txt'), 'precious');
  return target;
}

void describe('sweepHudHome', () => {
  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'codebuddy-hud-sweep-')));
    home = { cacheRoot: path.join(root, 'cache'), configRoot: path.join(root, 'config') };
    cacheDir = path.join(home.cacheRoot, 'codebuddy-hud');
    configDir = path.join(home.configRoot, 'codebuddy-hud');
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  void it('removes caches but keeps the config by default', () => {
    seed();
    assert.deepEqual(sweepHudHome(home, false), [cacheDir]);
    assert.equal(fs.existsSync(cacheDir), false);
    assert.equal(fs.existsSync(configDir), true);
  });

  void it('keeps an unscoped backup even when purging', () => {
    seed();
    fs.writeFileSync(path.join(cacheDir, BACKUP), '{"statusLine":{"type":"command","command":"x"}}');
    sweepHudHome(home, false);
    assert.equal(fs.existsSync(path.join(cacheDir, BACKUP)), true);
    assert.equal(fs.existsSync(path.join(cacheDir, 'frames')), false);
    sweepHudHome(home, true);
    assert.equal(fs.existsSync(path.join(cacheDir, BACKUP)), true);
  });

  void it('also removes the config with purge', () => {
    seed();
    assert.deepEqual(sweepHudHome(home, true), [cacheDir, configDir]);
    assert.equal(fs.existsSync(configDir), false);
  });

  void it('removes known cache files only, even inside frames', () => {
    seed();
    const key = '1234567890abcdef';
    const owned = [`git-${key}.json`, `transcript-${key}.json`, `frames/${key}.json`];
    const other = ['settings.json', 'frames/notes.json', 'git-other.json'];
    for (const file of [...owned, ...other]) fs.writeFileSync(path.join(cacheDir, file), '{}');
    sweepHudHome(home, true);
    for (const file of owned) assert.equal(fs.existsSync(path.join(cacheDir, file)), false);
    for (const file of other) assert.equal(fs.existsSync(path.join(cacheDir, file)), true);
  });

  void it('does nothing when Hud Home does not exist', () => {
    assert.deepEqual(sweepHudHome(home, true), []);
  });

  void it('refuses a symlinked Hud Home and keeps the link target intact', () => {
    seed();
    const target = seedTarget();
    fs.rmSync(cacheDir, { recursive: true });
    fs.symlinkSync(target, cacheDir, 'junction');
    assert.throws(() => sweepHudHome(home, true), /not a real directory/);
    assert.equal(fs.readFileSync(path.join(target, 'sub', 'keep.txt'), 'utf8'), 'precious');
    assert.equal(fs.existsSync(configDir), true);
  });

  void it('leaves an unknown symlink and its target intact', () => {
    seed();
    const target = seedTarget();
    fs.symlinkSync(target, path.join(cacheDir, 'link'), 'junction');
    assert.deepEqual(sweepHudHome(home, false), [cacheDir]);
    assert.equal(fs.lstatSync(path.join(cacheDir, 'link')).isSymbolicLink(), true);
    assert.equal(fs.readFileSync(path.join(target, 'sub', 'keep.txt'), 'utf8'), 'precious');
  });
});
