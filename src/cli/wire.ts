import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { getErrCode, isRecord, nonEmptyStr } from '../domain/guards.ts';
import {
  ensureHudDirectory,
  readJsonStrict,
  requireDirectoryIfPresent,
  writeFileAtomic,
} from '../platform/atomic-fs.ts';
import { cacheKey } from '../platform/cache-key.ts';
import { resolveDirectory, toComparePath } from '../platform/paths.ts';

export interface WireTarget {
  readonly settingsPath: string;
  readonly backupPath: string;
  readonly nodePath: string;
  readonly entryPath: string;
  /** Picks the quoting: the host runs the command through cmd.exe on Windows and `/bin/sh` elsewhere. */
  readonly platform: NodeJS.Platform;
}

export type WireOutcome = 'wired' | 'updated' | 'unchanged';
export type UnwireOutcome = 'restored' | 'removed' | 'not-owned' | 'not-wired' | 'restore-pending';

function posixQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

// cmd.exe treats single quotes literally; double quotes need no escaping because Windows paths cannot contain them.
function cmdQuote(value: string): string {
  return `"${value}"`;
}

export function buildStatusLineCommand(nodePath: string, entryPath: string, platform: NodeJS.Platform): string {
  const quote = platform === 'win32' ? cmdQuote : posixQuote;
  return `${quote(nodePath)} ${quote(entryPath)}`;
}

interface Installation {
  readonly command: string;
  readonly entryPath: string;
}

interface WiringRecord {
  readonly settingsPath: string;
  readonly installed: Installation;
  readonly prior: Installation | null;
  readonly previous: { readonly statusLine: unknown } | null;
}

export function makeWireTarget(settings: string, hudConfigDir: string, entryPath: string): WireTarget {
  const settingsPath = path.join(resolveDirectory(path.dirname(settings)), path.basename(settings));
  const key = cacheKey(toComparePath(settingsPath));
  return {
    settingsPath,
    backupPath: path.join(hudConfigDir, `statusline-${key}.json`),
    entryPath,
    nodePath: process.execPath,
    platform: process.platform,
  };
}

function isInstallation(value: unknown): value is Installation {
  return isRecord(value) && nonEmptyStr(value.entryPath) !== undefined && nonEmptyStr(value.command) !== undefined;
}

function readWiring(target: WireTarget): WiringRecord | null {
  requireDirectoryIfPresent(path.dirname(target.backupPath));
  const raw = readJsonStrict(target.backupPath);
  if (raw === undefined) return null;
  if (
    !isRecord(raw) ||
    typeof raw.settingsPath !== 'string' ||
    toComparePath(raw.settingsPath) !== toComparePath(target.settingsPath) ||
    !isInstallation(raw.installed) ||
    !(raw.prior === null || isInstallation(raw.prior)) ||
    !(raw.previous === null || (isRecord(raw.previous) && Object.hasOwn(raw.previous, 'statusLine')))
  ) {
    throw new Error(`Invalid or mismatched statusLine backup: ${target.backupPath}`);
  }
  return {
    settingsPath: raw.settingsPath,
    installed: raw.installed,
    prior: raw.prior,
    previous: raw.previous === null ? null : { statusLine: raw.previous.statusLine },
  };
}

export function hasSavedStatusLine(target: WireTarget): boolean {
  return readWiring(target)?.previous != null;
}

function matchesCommand(value: unknown, command: string): boolean {
  return isRecord(value) && value.type === 'command' && value.command === command;
}

function matchingInstall(value: unknown, record: WiringRecord | null): Installation | null {
  if (!record) return null;
  if (matchesCommand(value, record.installed.command)) return record.installed;
  return record.prior && matchesCommand(value, record.prior.command) ? record.prior : null;
}

export function ownedEntryPath(value: unknown, target: WireTarget): string | null {
  const current = buildStatusLineCommand(target.nodePath, target.entryPath, target.platform);
  if (matchesCommand(value, current)) return target.entryPath;
  return matchingInstall(value, readWiring(target))?.entryPath ?? null;
}

function readSettings(settingsPath: string): Record<string, unknown> {
  const raw = readJsonStrict(settingsPath);
  if (raw === undefined) return {};
  if (!isRecord(raw)) throw new Error(`Refusing to modify ${settingsPath}: top level is not a JSON object`);
  return raw;
}

function writeSettings(settingsPath: string, settings: Record<string, unknown>): void {
  let mode = 0o600;
  try {
    mode = fs.statSync(settingsPath).mode & 0o777;
  } catch {
    // New file keeps the private default.
  }
  writeFileAtomic(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, { settingsMode: mode });
}

function ownerIsRunning(suffix: string): boolean {
  const match = /^([1-9]\d*)\.[a-zA-Z0-9]{6}$/.exec(suffix);
  if (!match) return false;
  const pid = Number(match[1]);
  if (!Number.isSafeInteger(pid) || pid > 0x7fff_ffff) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (getErrCode(error) === 'ESRCH') return false;
    if (getErrCode(error) === 'EPERM') return true;
    throw error;
  }
}

// Publish before inspecting peers so two writers cannot both observe an idle target.
// A crashed writer leaves only its own marker, never a shared lock that a successor must delete.
function withWiringLock<T>(target: WireTarget, apply: (target: WireTarget) => T): T {
  const dir = path.dirname(target.backupPath);
  if (!requireDirectoryIfPresent(dir)) ensureHudDirectory(dir);
  const prefix = `${path.basename(target.backupPath)}.lock.`;
  const marker = fs.mkdtempSync(path.join(dir, `${prefix}${process.pid}.`));
  try {
    for (const name of fs.readdirSync(dir)) {
      if (name === path.basename(marker) || !name.startsWith(prefix)) continue;
      if (ownerIsRunning(name.slice(prefix.length))) {
        throw new Error(`Wiring already in progress. Check ${path.join(dir, name)}`);
      }
    }
    return apply(target);
  } finally {
    fs.rmdirSync(marker);
  }
}

/** Points CodeBuddy Code's statusLine at this HUD, backing up any foreign statusLine first. */
export function wireStatusLine(target: WireTarget): WireOutcome {
  return withWiringLock(target, install);
}

function install(target: WireTarget): WireOutcome {
  const settings = readSettings(target.settingsPath);
  const current = settings.statusLine;
  const command = buildStatusLineCommand(target.nodePath, target.entryPath, target.platform);
  const record = readWiring(target);
  const owned = matchingInstall(current, record);
  const exact = matchesCommand(current, command);
  if (owned && exact) return 'unchanged';
  if (record && current !== undefined && !owned && !isDeepStrictEqual(current, record.previous?.statusLine)) {
    throw new Error(`Refusing to replace an unrestored statusLine backup. Check ${target.backupPath}`);
  }
  const next: WiringRecord = {
    settingsPath: target.settingsPath,
    installed: { entryPath: target.entryPath, command },
    prior: owned,
    previous: record ? record.previous : current === undefined || exact ? null : { statusLine: current },
  };
  writeFileAtomic(target.backupPath, `${JSON.stringify(next, null, 2)}\n`);
  if (exact) return 'unchanged';
  settings.statusLine = { type: 'command', command };
  writeSettings(target.settingsPath, settings);
  return owned ? 'updated' : 'wired';
}

export function unwireStatusLine(target: WireTarget): UnwireOutcome {
  // A read-only refusal must not create Hud Home just to hold a lock.
  if (!fs.lstatSync(path.dirname(target.backupPath), { throwIfNoEntry: false })) {
    const current = readSettings(target.settingsPath).statusLine;
    if (current === undefined) return 'not-wired';
    if (!matchesCommand(current, buildStatusLineCommand(target.nodePath, target.entryPath, target.platform))) {
      return 'not-owned';
    }
  }
  return withWiringLock(target, uninstall);
}

function uninstall(target: WireTarget): UnwireOutcome {
  const settings = readSettings(target.settingsPath);
  if (settings.statusLine === undefined) return hasSavedStatusLine(target) ? 'restore-pending' : 'not-wired';
  const record = readWiring(target);
  if (!record) {
    const command = buildStatusLineCommand(target.nodePath, target.entryPath, target.platform);
    if (!matchesCommand(settings.statusLine, command)) return 'not-owned';
    delete settings.statusLine;
    writeSettings(target.settingsPath, settings);
    return 'removed';
  }
  if (!matchingInstall(settings.statusLine, record)) return 'not-owned';
  if (record.previous !== null) settings.statusLine = record.previous.statusLine;
  else delete settings.statusLine;
  writeSettings(target.settingsPath, settings);
  fs.rmSync(target.backupPath, { force: true });
  return record.previous !== null ? 'restored' : 'removed';
}
