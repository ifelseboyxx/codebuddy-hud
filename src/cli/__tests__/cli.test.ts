import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { configureHud } from '../configure.ts';
import { buildStatusLineCommand, unwireStatusLine, type WireTarget, wireStatusLine } from '../wire.ts';

let dir: string;
let target: WireTarget;

function settings(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(target.settingsPath, 'utf8')) as Record<string, unknown>;
}

void describe('wire / unwire', () => {
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codebuddy-hud-wire-'));
    target = {
      settingsPath: path.join(dir, 'settings.json'),
      backupPath: path.join(dir, 'cache', 'statusline-backup.json'),
      nodePath: '/usr/bin/node',
      entryPath: "/opt/it's/codebuddy-hud/src/hud-entry.ts",
      platform: 'linux',
    };
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  void it('backs up a foreign statusLine, preserves other keys, and restores it on unwire', () => {
    const foreign = { type: 'command', command: 'other-hud' };
    fs.writeFileSync(target.settingsPath, JSON.stringify({ model: 'opus', statusLine: foreign }), { mode: 0o600 });

    assert.equal(wireStatusLine(target), 'wired');
    assert.deepEqual(settings().statusLine, {
      type: 'command',
      command: buildStatusLineCommand(target.nodePath, target.entryPath, target.platform),
    });
    assert.equal(settings().model, 'opus');
    if (process.platform !== 'win32') assert.equal(fs.statSync(target.settingsPath).mode & 0o777, 0o600);
    assert.equal(wireStatusLine(target), 'unchanged');

    assert.equal(unwireStatusLine(target), 'restored');
    assert.deepEqual(settings().statusLine, foreign);
    assert.equal(fs.existsSync(target.backupPath), false);
  });

  void it('removes its own statusLine when there was nothing to restore', () => {
    assert.equal(wireStatusLine(target), 'wired');
    assert.equal(unwireStatusLine(target), 'removed');
    assert.equal('statusLine' in settings(), false);
  });

  void it('keeps the original command recoverable when the user deletes statusLine before rewiring', () => {
    const foreign = { type: 'command', command: 'other-hud' };
    fs.writeFileSync(target.settingsPath, JSON.stringify({ statusLine: foreign }));
    assert.equal(wireStatusLine(target), 'wired');
    fs.writeFileSync(target.settingsPath, JSON.stringify({ model: 'kept' }));
    assert.equal(unwireStatusLine(target), 'restore-pending');
    assert.deepEqual(settings(), { model: 'kept' });
    assert.equal(wireStatusLine(target), 'wired');
    assert.equal(unwireStatusLine(target), 'restored');
    assert.deepEqual(settings(), { model: 'kept', statusLine: foreign });
  });

  void it('refuses to replace a new foreign command while the original backup is outstanding', () => {
    const original = { type: 'command', command: 'original' };
    fs.writeFileSync(target.settingsPath, JSON.stringify({ statusLine: original }));
    assert.equal(wireStatusLine(target), 'wired');
    const before = fs.readFileSync(target.backupPath);
    const other = { type: 'command', command: 'new' };
    fs.writeFileSync(target.settingsPath, JSON.stringify({ statusLine: other }));
    assert.throws(() => wireStatusLine(target), /unrestored/);
    assert.deepEqual(settings().statusLine, other);
    assert.deepEqual(fs.readFileSync(target.backupPath), before);
  });

  void it('treats an older codebuddy-hud install as its own on upgrade instead of backing it up', () => {
    const foreign = { type: 'command', command: 'other-hud' };
    fs.writeFileSync(target.settingsPath, JSON.stringify({ statusLine: foreign }));
    const oldInstall: WireTarget = {
      ...target,
      entryPath: '/home/u/.codebuddy/plugins/cache/codebuddy-hud/terminal-hud/0.1.0/dist/hud.mjs',
    };
    assert.equal(wireStatusLine(oldInstall), 'wired');

    const upgraded: WireTarget = { ...oldInstall, entryPath: oldInstall.entryPath.replace('0.1.0', '0.2.0') };
    assert.equal(wireStatusLine(upgraded), 'updated');
    assert.equal(unwireStatusLine(upgraded), 'restored');
    assert.deepEqual(settings().statusLine, foreign);
  });

  void it('can restore after an upgrade stops between writing the record and settings', () => {
    const foreign = { type: 'command', command: 'original' };
    fs.writeFileSync(target.settingsPath, JSON.stringify({ statusLine: foreign }));
    wireStatusLine(target);
    const before = fs.readFileSync(target.settingsPath);
    const upgrade = { ...target, entryPath: '/new/dist/hud.mjs' };
    assert.equal(wireStatusLine(upgrade), 'updated');
    fs.writeFileSync(target.settingsPath, before);
    assert.equal(unwireStatusLine(upgrade), 'restored');
    assert.deepEqual(settings().statusLine, foreign);
  });

  void it('keeps one recoverable installation when a second installer competes during an upgrade', (t) => {
    const original = { type: 'command', command: 'original' };
    fs.writeFileSync(target.settingsPath, JSON.stringify({ statusLine: original }));
    assert.equal(wireStatusLine(target), 'wired');
    const upgrade = { ...target, entryPath: '/upgrade/hud.mjs' };
    const rename = fs.renameSync;
    let competed = false;
    t.mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
      rename(from, to);
      if (to !== target.backupPath || competed) return;
      competed = true;
      assert.throws(() => wireStatusLine({ ...target, entryPath: '/other/hud.mjs' }), /in progress/);
      assert.throws(() => unwireStatusLine(target), /in progress/);
    });
    assert.equal(wireStatusLine(upgrade), 'updated');
    assert.equal(competed, true);
    assert.equal(unwireStatusLine(upgrade), 'restored');
    assert.deepEqual(settings().statusLine, original);
  });

  void it('can detach the exact current command without a record', () => {
    wireStatusLine(target);
    fs.unlinkSync(target.backupPath);
    assert.equal(unwireStatusLine(target), 'removed');
    assert.equal('statusLine' in settings(), false);
  });

  void it('quotes for /bin/sh on POSIX and for cmd.exe on Windows', () => {
    assert.equal(
      buildStatusLineCommand('/usr/bin/node', "/opt/it's/codebuddy-hud/dist/hud.mjs", 'darwin'),
      `'/usr/bin/node' '/opt/it'\\''s/codebuddy-hud/dist/hud.mjs'`,
    );
    assert.equal(
      buildStatusLineCommand(
        'C:\\Program Files\\nodejs\\node.exe',
        "C:\\Users\\o'neil\\codebuddy-hud\\dist\\hud.mjs",
        'win32',
      ),
      `"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\o'neil\\codebuddy-hud\\dist\\hud.mjs"`,
    );
  });

  void it('owns and restores its cmd.exe command on Windows, including an upgrade from the POSIX form', () => {
    const foreign = { type: 'command', command: 'other-hud' };
    fs.writeFileSync(target.settingsPath, JSON.stringify({ statusLine: foreign }));
    const windows: WireTarget = {
      ...target,
      nodePath: 'C:\\Program Files\\nodejs\\node.exe',
      entryPath: 'C:\\Users\\me\\.codebuddy\\plugins\\cache\\codebuddy-hud\\terminal-hud\\0.1.0\\dist\\hud.mjs',
      platform: 'win32',
    };
    assert.equal(wireStatusLine(target), 'wired');
    assert.equal(wireStatusLine(windows), 'updated');
    assert.deepEqual(settings().statusLine, {
      type: 'command',
      command: buildStatusLineCommand(windows.nodePath, windows.entryPath, 'win32'),
    });
    assert.equal(wireStatusLine(windows), 'unchanged');
    assert.equal(unwireStatusLine(windows), 'restored');
    assert.deepEqual(settings().statusLine, foreign);
  });

  void it('does not claim foreign commands that merely mention codebuddy-hud', () => {
    const lookalike = {
      type: 'command',
      command: "bash -c 'node ~/.codebuddy/plugins/cache/codebuddy-hud/x/dist/index.js'",
    };
    fs.writeFileSync(target.settingsPath, JSON.stringify({ statusLine: lookalike }));
    assert.equal(unwireStatusLine(target), 'not-owned');
    const cmdLookalike = { type: 'command', command: '"node" "C:\\codebuddy-hud\\dist\\hud.mjs" & calc' };
    fs.writeFileSync(target.settingsPath, JSON.stringify({ statusLine: cmdLookalike }));
    assert.equal(unwireStatusLine(target), 'not-owned');
  });

  void it('does not remove a similar path from another tool', () => {
    assert.equal(wireStatusLine(target), 'wired');
    const other = {
      type: 'command',
      command: buildStatusLineCommand(target.nodePath, '/opt/codebuddy-hud/otherdist/hud.mjs', target.platform),
    };
    fs.writeFileSync(target.settingsPath, JSON.stringify({ statusLine: other }));
    assert.equal(unwireStatusLine(target), 'not-owned');
    assert.deepEqual(settings().statusLine, other);
  });

  void it('rejects JSON null without replacing settings', () => {
    assert.equal(wireStatusLine(target), 'wired');
    fs.writeFileSync(target.settingsPath, 'null');
    assert.throws(() => wireStatusLine(target), /JSON object/);
    assert.equal(fs.readFileSync(target.settingsPath, 'utf8'), 'null');
  });

  void it('leaves invalid backup data and active settings intact', () => {
    fs.writeFileSync(target.settingsPath, JSON.stringify({ statusLine: { type: 'command', command: 'old' } }));
    assert.equal(wireStatusLine(target), 'wired');
    const before = fs.readFileSync(target.settingsPath);
    fs.writeFileSync(target.backupPath, '[]');
    assert.throws(() => unwireStatusLine(target), /backup/);
    assert.deepEqual(fs.readFileSync(target.settingsPath), before);
    assert.equal(fs.readFileSync(target.backupPath, 'utf8'), '[]');
  });

  void it('leaves Hud Home untouched when a foreign statusLine is active', () => {
    assert.equal(fs.existsSync(path.dirname(target.backupPath)), false);
    fs.writeFileSync(target.settingsPath, JSON.stringify({ statusLine: { type: 'command', command: 'x' } }));
    assert.equal(unwireStatusLine(target), 'not-owned');
    assert.equal(fs.existsSync(path.dirname(target.backupPath)), false);
  });

  void it(
    'leaves existing directory permissions alone on a foreign command',
    { skip: process.platform === 'win32' },
    () => {
      assert.equal(wireStatusLine(target), 'wired');
      const dir = path.dirname(target.backupPath);
      fs.chmodSync(dir, 0o750);
      fs.writeFileSync(target.settingsPath, JSON.stringify({ statusLine: { type: 'command', command: 'other' } }));
      assert.equal(unwireStatusLine(target), 'not-owned');
      assert.equal(fs.statSync(dir).mode & 0o777, 0o750);
    },
  );

  void it('rejects corrupt settings without modifying them', () => {
    assert.equal(wireStatusLine(target), 'wired');
    fs.writeFileSync(target.settingsPath, '{ broken');
    assert.throws(() => wireStatusLine(target), /invalid JSON/);
    assert.equal(fs.readFileSync(target.settingsPath, 'utf8'), '{ broken');
  });
});

void describe('configureHud', () => {
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codebuddy-hud-config-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  void it('switches presets, toggles lines and segments, and validates keys', () => {
    const file = path.join(dir, 'config.json');
    const none = { enable: [], disable: [], set: [], reset: false };
    configureHud(file, { ...none, disable: ['cost'] });
    assert.equal(configureHud(file, { ...none }).segments.cost, false);

    const minimal = configureHud(file, { ...none, preset: 'minimal', enable: ['agents'] });
    assert.deepEqual(minimal.lines, ['identity', 'usage', 'agents']);
    assert.equal(minimal.segments.cost, false);

    assert.equal(configureHud(file, { ...none, set: ['maxAgentChips=4'] }).maxAgentChips, 4);
    assert.throws(() => configureHud(file, { ...none, set: ['maxAgentChips=99'] }), /out of range/);
    assert.throws(() => configureHud(file, { ...none, set: ['costCurrency=usd'] }), /Unknown key/);
    assert.throws(() => configureHud(file, { ...none, enable: ['nope'] }), /Unknown line or segment/);
    assert.throws(() => configureHud(file, { ...none, preset: 'compact' }), /Unknown preset/);
  });

  void it('refuses a fourth line but lets one request swap a line in', () => {
    const file = path.join(dir, 'config.json');
    const none = { enable: [], disable: [], set: [], reset: false };
    assert.deepEqual(configureHud(file, { ...none, preset: 'full' }).lines, ['identity', 'usage', 'activity']);
    assert.throws(() => configureHud(file, { ...none, enable: ['todos'] }), /at most 3 status rows/);
    assert.deepEqual(configureHud(file, { ...none, disable: ['activity'], enable: ['todos'] }).lines, [
      'identity',
      'usage',
      'todos',
    ]);
  });
});
