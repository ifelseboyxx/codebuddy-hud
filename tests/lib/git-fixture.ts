import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';

export const GIT_TIMEOUT_MS: number = 10_000;
export const NULL_DEVICE: string = process.platform === 'win32' ? 'NUL' : '/dev/null';

export interface IsolatedGitFixture {
  readonly root: string;
  readonly repo: string;
  readonly cacheDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly gitIn: (args: readonly string[]) => void;
}

export function withEnvOverrides<T>(overrides: Readonly<Record<string, string | undefined>>, fn: () => T): T {
  const saved = new Map<string, string | undefined>();
  for (const [key, val] of Object.entries(overrides)) {
    saved.set(key, process.env[key]);
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }
  try {
    return fn();
  } finally {
    for (const [key, prev] of saved) {
      if (prev === undefined) delete process.env[key];
      else process.env[key] = prev;
    }
  }
}

export function createIsolatedGitFixture(t: TestContext): IsolatedGitFixture {
  const root = mkdtempSync(path.join(os.tmpdir(), 'codebuddy-hud-git-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'repo');
  const home = path.join(root, 'isolated-home');
  const xdgConfig = path.join(root, 'isolated-xdg');
  const codebuddyDir = path.join(root, 'isolated-codebuddy');
  mkdirSync(repo, { recursive: true });
  mkdirSync(home, { recursive: true });
  mkdirSync(xdgConfig, { recursive: true });
  mkdirSync(codebuddyDir, { recursive: true });
  const env: Record<string, string | undefined> = {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: xdgConfig,
    CODEBUDDY_CONFIG_DIR: codebuddyDir,
    GIT_CONFIG_GLOBAL: NULL_DEVICE,
    GIT_CONFIG_NOSYSTEM: '1',
  };
  execFileSync('git', ['init', '-q', '-b', 'main', repo], {
    timeout: GIT_TIMEOUT_MS,
    env: { ...process.env, ...env },
  });
  const gitIn = (args: readonly string[]): void => {
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: repo,
      timeout: GIT_TIMEOUT_MS,
      env: { ...process.env, ...env },
    });
  };
  return { root, repo, cacheDir: path.join(root, 'cache'), env, gitIn };
}
