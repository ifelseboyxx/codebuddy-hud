import fs from 'node:fs';
import path from 'node:path';

import { isFiniteNum, isRecord } from '../domain/guards.ts';
import type { StdinData } from '../domain/types.ts';
import {
  ensureHudDirectory,
  readJsonQuiet,
  requireDirectoryIfPresent,
  writeFileAtomic,
} from '../platform/atomic-fs.ts';
import { cacheKey, FRAME_NAME } from '../platform/cache-key.ts';
import { codebuddyConfigDir, toComparePath, usableCacheDir } from '../platform/paths.ts';
import { parseStdin, projectDirOf } from './stdin.ts';

const FRAMES_DIR = 'frames';

type Env = NodeJS.ProcessEnv;

export interface LastFrame {
  readonly stdin: string;
  readonly termWidth: number;
  readonly atMs: number;
}

interface ParsedFrame {
  readonly data: StdinData;
  readonly termWidth: number;
  readonly atMs: number;
}

function framesDir(env: Env): string | null {
  const cache = usableCacheDir(env);
  if (cache === null) return null;
  const dir = path.join(cache, FRAMES_DIR);
  try {
    requireDirectoryIfPresent(dir);
    return dir;
  } catch {
    return null;
  }
}

function hostKey(env: Env): string {
  return cacheKey(toComparePath(codebuddyConfigDir(env)));
}

function frameName(projectDir: string, host: string): string {
  return `${cacheKey(`${host}:${toComparePath(projectDir)}`)}.json`;
}

function readFrame(file: string, host: string): ParsedFrame | null {
  const raw = readJsonQuiet(file);
  if (
    !isRecord(raw) ||
    raw.host !== host ||
    typeof raw.stdin !== 'string' ||
    !isFiniteNum(raw.termWidth) ||
    !isFiniteNum(raw.atMs)
  ) {
    return null;
  }
  const data = parseStdin(raw.stdin);
  const project = projectDirOf(data);
  if (project === undefined || frameName(project, host) !== path.basename(file)) return null;
  return { data, termWidth: raw.termWidth, atMs: raw.atMs };
}

export function rememberFrame(frame: LastFrame, projectDir: string, env: Env): void {
  try {
    const dir = framesDir(env);
    if (dir === null) return;
    ensureHudDirectory(path.dirname(dir));
    const host = hostKey(env);
    writeFileAtomic(path.join(dir, frameName(projectDir, host)), JSON.stringify({ ...frame, host }));
  } catch {
    // Best-effort: a missing frame only disables the live preview and the MCP tool.
  }
}

export function readProjectFrame(projectDir: string, env: Env): ParsedFrame | null {
  const dir = framesDir(env);
  if (dir === null) return null;
  const host = hostKey(env);
  return readFrame(path.join(dir, frameName(projectDir, host)), host);
}

/** The most recently rendered frame across projects in this CodeBuddy configuration. */
export function readLatestFrame(env: Env): ParsedFrame | null {
  const dir = framesDir(env);
  if (dir === null) return null;
  const host = hostKey(env);
  let entries: string[];
  try {
    entries = fs.readdirSync(dir).filter((name) => FRAME_NAME.test(name));
  } catch {
    return null;
  }
  let latest: ParsedFrame | null = null;
  for (const name of entries) {
    const frame = readFrame(path.join(dir, name), host);
    if (frame !== null && (latest === null || frame.atMs > latest.atMs)) latest = frame;
  }
  return latest;
}
