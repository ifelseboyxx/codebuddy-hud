import { execFileSync } from 'node:child_process';
import path from 'node:path';

import { isFiniteNum, isRecord, nonEmptyStr, posInt } from '../domain/guards.ts';
import { sanitizeTerminalLabel } from '../domain/text.ts';
import type { GitStatusInfo } from '../domain/types.ts';
import { readJsonQuiet, writeFileAtomic } from '../platform/atomic-fs.ts';
import { cacheKey } from '../platform/cache-key.ts';
import { countUntrackedLines, extractUntrackedPaths } from './git-untracked.ts';

const CACHE_TTL_MS = 3_000;
const GIT_TIMEOUT_MS = 800;
const MAX_OUTPUT_BYTES = 4 << 20;
const DETACHED_SHA_LEN = 7;
const BRANCH_HEAD_PREFIX = '# branch.head ';
const BRANCH_OID_PREFIX = '# branch.oid ';
const STASH_PREFIX = '# stash ';
const NULL_DEVICE = process.platform === 'win32' ? 'NUL' : '/dev/null';
// Never run repository-controlled programs (fsmonitor, hooks, external diff drivers, filters) from the status line.
const SAFE_GIT_OPTIONS: readonly string[] = [
  '--no-pager',
  '--no-optional-locks',
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.untrackedCache=false',
  '-c',
  'core.quotePath=false',
  '-c',
  'status.relativePaths=false',
  '-c',
  'safe.bareRepository=explicit',
  '-c',
  `core.hooksPath=${NULL_DEVICE}`,
  '-c',
  'diff.external=',
];
// `--no-relative` keeps a user's `diff.relative` from scoping counts to the cwd subfolder.
const SAFE_DIFF_FLAGS: readonly string[] = [
  '--no-color',
  '--numstat',
  '--no-ext-diff',
  '--no-textconv',
  '--no-relative',
  '--ignore-submodules=all',
];
// Cross-repo sync: driver neutralization pattern and cap stay aligned with agy-hud src/collectors/git-env.ts.
const FILTER_KEY_PATTERN = '^(filter|diff)\\..*\\.(clean|process|smudge|textconv|command)$';
const FILTER_DRIVER_RE = /^filter\.(.+)\.(?:clean|process|smudge)$/;
const MAX_NEUTRALIZED_CONFIG_ENTRIES = 256;
const PRESERVED_GIT_ENV_KEYS = new Set(['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM', 'GIT_CONFIG_NOSYSTEM']);

function buildCleanGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, val] of Object.entries(process.env)) {
    if (val === undefined) continue;
    const upper = key.toUpperCase();
    if (upper.startsWith('GIT_') && !PRESERVED_GIT_ENV_KEYS.has(upper)) continue;
    env[key] = val;
  }
  env.GIT_OPTIONAL_LOCKS = '0';
  env.GIT_TERMINAL_PROMPT = '0';
  env.GIT_NO_LAZY_FETCH = '1';
  env.GIT_ALLOW_PROTOCOL = '';
  env.GIT_ATTR_NOSYSTEM = '1';
  env.LC_ALL = 'C';
  return env;
}

function git(cwd: string, args: readonly string[], env: NodeJS.ProcessEnv, input?: string): string | null {
  try {
    return execFileSync('git', [...SAFE_GIT_OPTIONS, ...args], {
      cwd,
      encoding: 'utf8',
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES,
      input: input ?? '',
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
      env,
    });
  } catch {
    return null;
  }
}

/** Neutralizes repo-defined filter/diff driver commands via GIT_CONFIG_COUNT before querying the worktree. */
function buildNeutralizedGitEnv(cwd: string, baseEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv | null {
  let out = '';
  try {
    out = execFileSync(
      'git',
      [...SAFE_GIT_OPTIONS, 'config', '--includes', '--null', '--name-only', '--get-regexp', FILTER_KEY_PATTERN],
      {
        cwd,
        encoding: 'utf8',
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: MAX_OUTPUT_BYTES,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
        env: baseEnv,
      },
    );
  } catch (err: unknown) {
    const status =
      typeof err === 'object' && err !== null && 'status' in err ? (err as { status?: unknown }).status : null;
    if (status !== 1) return null;
  }
  const overrides = new Map<string, string>();
  for (const entry of out.split('\0')) {
    const key = entry.split('\n')[0]?.trim() ?? '';
    if (key.length === 0) continue;
    overrides.set(key, '');
    const filterMatch = FILTER_DRIVER_RE.exec(key);
    if (filterMatch?.[1] !== undefined) {
      overrides.set(`filter.${filterMatch[1]}.required`, 'false');
    }
    if (overrides.size > MAX_NEUTRALIZED_CONFIG_ENTRIES) return null;
  }
  if (overrides.size === 0) return baseEnv;
  const nextEnv: NodeJS.ProcessEnv = { ...baseEnv };
  let idx = 0;
  for (const [key, value] of overrides) {
    nextEnv[`GIT_CONFIG_KEY_${String(idx)}`] = key;
    nextEnv[`GIT_CONFIG_VALUE_${String(idx)}`] = value;
    idx += 1;
  }
  nextEnv.GIT_CONFIG_COUNT = String(idx);
  return nextEnv;
}

interface MutableStatus {
  branch: string;
  oid: string;
  changedFiles: number;
  staged: number;
  modified: number;
  deleted: number;
  renamed: number;
  untracked: number;
  conflicted: number;
  stash: number;
  ahead: number;
  behind: number;
}

function applyChangeXY(status: MutableStatus, xy: string): void {
  const [x = '.', y = '.'] = xy;
  if (x !== '.') status.staged += 1;
  if (x === 'R' || x === 'C') status.renamed += 1;
  if (y === 'M' || y === 'T') status.modified += 1;
  if (x === 'D' || y === 'D') status.deleted += 1;
}

/** Parses `git status --porcelain=v2 --branch --show-stash --untracked-files=all`. */
export function parsePorcelainV2(output: string): Omit<GitStatusInfo, 'diffAdded' | 'diffDeleted'> | null {
  const s: MutableStatus = {
    branch: '',
    oid: '',
    changedFiles: 0,
    staged: 0,
    modified: 0,
    deleted: 0,
    renamed: 0,
    untracked: 0,
    conflicted: 0,
    stash: 0,
    ahead: 0,
    behind: 0,
  };
  for (const line of output.split('\n')) {
    if (line.startsWith(BRANCH_HEAD_PREFIX)) s.branch = line.slice(BRANCH_HEAD_PREFIX.length).trim();
    else if (line.startsWith(BRANCH_OID_PREFIX)) s.oid = line.slice(BRANCH_OID_PREFIX.length).trim();
    else if (line.startsWith('# branch.ab ')) {
      const match = /\+(\d+) -(\d+)/.exec(line);
      s.ahead = Number(match?.[1] ?? 0);
      s.behind = Number(match?.[2] ?? 0);
    } else if (line.startsWith(STASH_PREFIX)) s.stash = posInt(Number(line.slice(STASH_PREFIX.length)));
    else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      s.changedFiles += 1;
      applyChangeXY(s, line.slice(2, 4));
    } else if (line.startsWith('u ')) {
      s.changedFiles += 1;
      s.conflicted += 1;
    } else if (line.startsWith('? ')) {
      s.changedFiles += 1;
      s.untracked += 1;
    }
  }
  if (s.branch.length === 0) return null;
  // `@` marks a detached HEAD, as in codex-hud.
  const branch =
    s.branch === '(detached)' ? (s.oid.length > 0 ? `@${s.oid.slice(0, DETACHED_SHA_LEN)}` : 'HEAD') : s.branch;
  const dirty = s.changedFiles > 0;
  return {
    branch: sanitizeTerminalLabel(branch),
    dirty,
    changedFiles: s.changedFiles,
    staged: s.staged,
    modified: s.modified,
    deleted: s.deleted,
    renamed: s.renamed,
    untracked: s.untracked,
    conflicted: s.conflicted,
    stash: s.stash,
    ahead: s.ahead,
    behind: s.behind,
  };
}

/** Sums `git diff --numstat` lines; binary files (`-`) count as zero. */
export function parseNumstat(output: string): { readonly added: number; readonly deleted: number } {
  let added = 0;
  let deleted = 0;
  for (const line of output.split('\n')) {
    const [a, d] = line.split('\t');
    added += posInt(Number(a));
    deleted += posInt(Number(d));
  }
  return { added, deleted };
}

const UNBORN_HEAD_RE = /^# branch\.oid \(initial\)$/m;

/** Diff base for `+N -M`: HEAD, or the empty tree on an unborn branch so staged files still count. */
function diffBase(cwd: string, status: string, env: NodeJS.ProcessEnv): string | null {
  if (!UNBORN_HEAD_RE.test(status)) return 'HEAD';
  return nonEmptyStr(git(cwd, ['hash-object', '-t', 'tree', '--stdin'], env, ''))?.trim() ?? null;
}

function readGitStatus(cwd: string): GitStatusInfo | null {
  const env = buildNeutralizedGitEnv(cwd, buildCleanGitEnv());
  if (env === null) return null;
  const status = git(cwd, ['status', '--porcelain=v2', '--branch', '--show-stash', '--untracked-files=all'], env);
  if (status === null) return null;
  const parsed = parsePorcelainV2(status);
  if (parsed === null) return null;
  const hasTrackedChanges = parsed.changedFiles > parsed.untracked;
  const base = hasTrackedChanges ? diffBase(cwd, status, env) : null;
  const diff = parseNumstat(base === null ? '' : (git(cwd, ['diff', ...SAFE_DIFF_FLAGS, base, '--'], env) ?? ''));
  let untrackedAdded = 0;
  if (parsed.untracked > 0) {
    const repoRoot = nonEmptyStr(git(cwd, ['rev-parse', '--show-toplevel'], env))?.trim();
    if (repoRoot !== undefined) {
      untrackedAdded = countUntrackedLines(repoRoot, extractUntrackedPaths(status));
    }
  }
  return { ...parsed, diffAdded: diff.added + untrackedAdded, diffDeleted: diff.deleted };
}

function isGitStatus(value: unknown): value is GitStatusInfo {
  return (
    isRecord(value) &&
    typeof value.branch === 'string' &&
    typeof value.dirty === 'boolean' &&
    isFiniteNum(value.changedFiles)
  );
}

/** Cached per working directory so the ~300 ms statusline cadence does not fork git every tick. */
export function collectGit(cwd: string, cacheDir: string | null, nowMs: number): GitStatusInfo | null {
  if (cacheDir === null) return readGitStatus(cwd);
  const cacheFile = path.join(cacheDir, `git-${cacheKey(path.resolve(cwd))}.json`);
  const cached = readJsonQuiet(cacheFile);
  if (isRecord(cached) && isFiniteNum(cached.atMs) && nowMs - cached.atMs >= 0 && nowMs - cached.atMs < CACHE_TTL_MS) {
    if (cached.info === null) return null;
    if (isGitStatus(cached.info)) return normalize(cached.info);
  }
  const info = readGitStatus(cwd);
  try {
    writeFileAtomic(cacheFile, JSON.stringify({ atMs: nowMs, info }));
  } catch {
    // Best-effort cache.
  }
  return info;
}

function normalize(info: GitStatusInfo): GitStatusInfo {
  return {
    branch: sanitizeTerminalLabel(info.branch),
    dirty: info.dirty,
    changedFiles: posInt(info.changedFiles),
    staged: posInt(info.staged),
    modified: posInt(info.modified),
    deleted: posInt(info.deleted),
    renamed: posInt(info.renamed),
    untracked: posInt(info.untracked),
    conflicted: posInt(info.conflicted),
    stash: posInt(info.stash),
    ahead: posInt(info.ahead),
    behind: posInt(info.behind),
    diffAdded: posInt(info.diffAdded),
    diffDeleted: posInt(info.diffDeleted),
  };
}
