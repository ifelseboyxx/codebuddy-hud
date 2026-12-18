import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { readLatestFrame, readProjectFrame, rememberFrame } from '../last-frame.ts';

let root: string;
let env: NodeJS.ProcessEnv;

void describe('last frame store', () => {
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'codebuddy-hud-frames-'));
    env = {
      XDG_CACHE_HOME: root,
      XDG_CONFIG_HOME: path.join(root, 'config'),
      CODEBUDDY_CONFIG_DIR: path.join(root, 'host'),
    };
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  void it('keeps one frame per project and returns the newest across projects', () => {
    rememberFrame({ stdin: '{"cwd":"/work/a"}', termWidth: 100, atMs: 1 }, '/work/a', env);
    rememberFrame({ stdin: '{"cwd":"/work/b"}', termWidth: 80, atMs: 2 }, '/work/b', env);
    rememberFrame({ stdin: '{"workspace":{"project_dir":"/work/a"}}', termWidth: 120, atMs: 3 }, '/work/a', env);
    assert.equal(readProjectFrame('/work/a', env)?.termWidth, 120);
    assert.equal(readProjectFrame('/work/b', env)?.termWidth, 80);
    assert.equal(readProjectFrame('/work/c', env), null);
    assert.equal(readLatestFrame(env)?.termWidth, 120);
  });

  void it('isolates projects and the latest preview by host configuration in one cache', () => {
    const other = { ...env, CODEBUDDY_CONFIG_DIR: path.join(root, 'other') };
    const stdin = '{"cwd":"/work/a"}';
    rememberFrame({ stdin, termWidth: 90, atMs: 1 }, '/work/a', env);
    assert.equal(readProjectFrame('/work/a', env)?.termWidth, 90);
    assert.equal(readProjectFrame('/work/a', other), null);
    assert.equal(readLatestFrame(other), null);
    rememberFrame({ stdin, termWidth: 130, atMs: 2 }, '/work/a', other);
    assert.equal(readProjectFrame('/work/a', env)?.termWidth, 90);
    assert.equal(readLatestFrame(env)?.termWidth, 90);
    assert.equal(readLatestFrame(other)?.termWidth, 130);
  });

  void it('refuses a stored payload for the wrong project in both readers', () => {
    rememberFrame({ stdin: '{"cwd":"/work/a"}', termWidth: 100, atMs: 1 }, '/work/a', env);
    assert.equal(readProjectFrame('/work/a', env)?.termWidth, 100);
    assert.equal(readLatestFrame(env)?.termWidth, 100);
    const dir = path.join(root, 'codebuddy-hud', 'frames');
    const [name] = fs.readdirSync(dir);
    assert.ok(name);
    assert.match(name, /^[a-f0-9]{16}\.json$/);
    const file = path.join(dir, name);
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    fs.writeFileSync(
      file,
      JSON.stringify({ ...raw, stdin: '{"workspace":{"project_dir":"/work/b"},"cwd":"/work/a"}' }),
    );
    assert.equal(readProjectFrame('/work/a', env), null);
    assert.equal(readLatestFrame(env), null);
  });

  void it('never stores frames through a linked cache or in the host directory', () => {
    const frame = { stdin: '{"cwd":"/work/a"}', termWidth: 100, atMs: 5 };
    const cache = path.join(root, 'codebuddy-hud');
    rememberFrame(frame, '/work/a', { ...env, CODEBUDDY_CONFIG_DIR: cache });
    assert.equal(fs.existsSync(cache), false);
    const other = path.join(root, 'other');
    fs.mkdirSync(other);
    fs.symlinkSync(other, cache, 'junction');
    rememberFrame(frame, '/work/a', env);
    assert.deepEqual(fs.readdirSync(other), []);
    assert.equal(readProjectFrame('/work/a', env), null);
  });

  void it(
    'restricts existing Hud Home directories without changing the XDG base',
    { skip: process.platform === 'win32' },
    () => {
      const cache = path.join(root, 'codebuddy-hud');
      const frames = path.join(cache, 'frames');
      fs.mkdirSync(frames, { recursive: true });
      for (const dir of [root, cache, frames]) fs.chmodSync(dir, 0o755);
      rememberFrame({ stdin: '{"cwd":"/work/a"}', termWidth: 100, atMs: 1 }, '/work/a', env);
      assert.equal(readLatestFrame(env)?.termWidth, 100);
      assert.equal(fs.statSync(root).mode & 0o777, 0o755);
      assert.equal(fs.statSync(cache).mode & 0o777, 0o700);
      assert.equal(fs.statSync(frames).mode & 0o777, 0o700);
    },
  );

  void it('writes owner-only files and skips corrupt frames', () => {
    rememberFrame({ stdin: '{"cwd":"/work/a"}', termWidth: 100, atMs: 5 }, '/work/a', env);
    const dir = path.join(root, 'codebuddy-hud', 'frames');
    const [name] = fs.readdirSync(dir);
    assert.ok(name);
    const file = path.join(dir, name);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(readLatestFrame(env)?.termWidth, 100);
    fs.writeFileSync(file, '{broken');
    assert.equal(readLatestFrame(env), null);
  });
});
