import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { visibleLen } from '../src/render/ansi.ts';
import { createTempDirTracker, REPO_ROOT, writeJson } from './helpers.ts';

const CLI_ENTRY = path.join(REPO_ROOT, 'src', 'cli-entry.ts');
const HUD_ENTRY = path.join(REPO_ROOT, 'src', 'hud-entry.ts');
const SPAWN_TIMEOUT_MS = 10_000;
// The HUD gives up on stdin after 2 s; the rest is CI scheduling headroom.
const STDIN_EXIT_DEADLINE_MS = 8_000;

const tracker = createTempDirTracker();
let home: string;

function isolatedEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH,
    HOME: home,
    USERPROFILE: home,
    XDG_CACHE_HOME: path.join(home, 'cache'),
    XDG_CONFIG_HOME: path.join(home, 'config'),
    CODEBUDDY_CONFIG_DIR: path.join(home, '.codebuddy'),
    NODE_NO_WARNINGS: '1',
    NO_COLOR: '1',
    ...extra,
  };
}

function cli(args: readonly string[], cwd: string, extra: NodeJS.ProcessEnv = {}): string {
  const res = spawnSync(process.execPath, [CLI_ENTRY, ...args], {
    cwd,
    env: isolatedEnv(extra),
    encoding: 'utf8',
    timeout: SPAWN_TIMEOUT_MS,
  });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout;
}

void describe('entry points', () => {
  beforeEach(() => {
    home = fs.realpathSync(tracker.makeTempDir('codebuddy-hud-entry-'));
  });

  afterEach(() => {
    tracker.cleanup();
  });

  void it('status reports a project statusLine that overrides the user setting', () => {
    const project = path.join(home, 'project');
    fs.mkdirSync(project);
    assert.doesNotMatch(cli(['status'], project), /^override:/m);

    const local = path.join(project, '.codebuddy', 'settings.local.json');
    writeJson(local, { statusLine: { type: 'command', command: 'other-hud' } });
    const out = cli(['status'], project);
    assert.ok(out.includes(`override:   ${local} sets statusLine (foreign)`), out);
  });

  void it('status does not mistake the user settings for a project override when run from home', () => {
    writeJson(path.join(home, '.codebuddy', 'settings.json'), { statusLine: { type: 'command', command: 'x' } });
    const out = cli(['status'], home);
    assert.match(out, /^statusLine: foreign$/m);
    assert.doesNotMatch(out, /^override:/m);
  });

  void it('preview sizes fixture rows to CODEBUDDY_HUD_WIDTH', () => {
    const widths = cli(['preview', '--no-color'], home, { CODEBUDDY_HUD_WIDTH: '60' })
      .trimEnd()
      .split('\n')
      .map((line) => visibleLen(line));
    assert.ok(widths.length > 0);
    assert.ok(Math.max(...widths) <= 59, `rows up to ${Math.max(...widths)} cols at width 60`);
  });

  void it('the status line exits after the stdin timeout even when the host keeps the pipe open', async () => {
    const child = spawn(process.execPath, [HUD_ENTRY], {
      cwd: home,
      env: isolatedEnv({ CODEBUDDY_HUD_WIDTH: '80' }),
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let stdout = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stdin.write(JSON.stringify({ model: { display_name: 'Open' } }));

    const exited = Promise.all([once(child, 'exit'), once(child.stdout, 'end')]).then(() => 'exited');
    let timer: NodeJS.Timeout | undefined;
    const hung = new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve('hung'), STDIN_EXIT_DEADLINE_MS);
    });
    const outcome = await Promise.race([exited, hung]);
    clearTimeout(timer);
    child.stdin.destroy();
    child.kill();

    assert.equal(outcome, 'exited');
    assert.equal(child.exitCode, 0);
    assert.match(stdout, /^\[Open\]/);
  });
});
