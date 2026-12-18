#!/usr/bin/env node
import { existsSync, lstatSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { configureHud } from './cli/configure.ts';
import { runPreview } from './cli/preview.ts';
import { checkHudHome, sweepHudHome } from './cli/sweep.ts';
import {
  hasSavedStatusLine,
  makeWireTarget,
  ownedEntryPath,
  unwireStatusLine,
  type WireTarget,
  wireStatusLine,
} from './cli/wire.ts';
import { readHudConfig } from './collectors/config-store.ts';
import { isPresetId, PRESET_IDS } from './domain/config.ts';
import { errorMessage, isRecord } from './domain/guards.ts';
import { readJsonQuiet } from './platform/atomic-fs.ts';
import {
  codebuddySettingsPath,
  hudCacheDir,
  hudCacheRoot,
  hudConfigPath,
  hudConfigRoot,
  requireHudDirectory,
  toComparePath,
} from './platform/paths.ts';
import { colorDepth, resolveTermWidth } from './platform/terminal.ts';

const HELP = `codebuddy-hud — live statusline HUD for CodeBuddy Code

Usage:
  codebuddy-hud preview [--preset <p> | --all] [--width <n>] [--live] [--no-color]
  codebuddy-hud configure [<preset>] [--enable a,b] [--disable a,b] [--set key=value] [--reset] [--show]
  codebuddy-hud wire        Point CodeBuddy Code's statusLine at this HUD (backs up a foreign one)
  codebuddy-hud unwire [--purge]
                         Restore the backed-up statusLine (only if the current one is ours) and
                         remove caches; --purge also removes the config
  codebuddy-hud status      Show wiring and config locations

Presets: ${PRESET_IDS.join(', ')}`;

/** The HUD entry next to this CLI: `dist/hud.mjs` when bundled, `src/hud-entry.ts` when run from source. */
function hudEntryPath(): string {
  const self = fileURLToPath(import.meta.url);
  return path.join(path.dirname(self), self.endsWith('.mjs') ? 'hud.mjs' : 'hud-entry.ts');
}

function wireTarget(env: NodeJS.ProcessEnv): WireTarget {
  return makeWireTarget(codebuddySettingsPath(env), path.dirname(hudConfigPath(env)), hudEntryPath());
}

function checkedTarget(env: NodeJS.ProcessEnv): WireTarget {
  requireHudDirectory(hudCacheDir(env), env);
  requireHudDirectory(path.dirname(hudConfigPath(env)), env);
  checkHudHome({ cacheRoot: hudCacheRoot(env), configRoot: hudConfigRoot(env) });
  const target = wireTarget(env);
  const legacy = path.join(hudCacheDir(env), 'statusline-backup.json');
  if (lstatSync(legacy, { throwIfNoEntry: false }) && !existsSync(target.backupPath)) {
    throw new Error(
      `Cannot identify the settings file for the old backup. Review and move ${legacy} before continuing.`,
    );
  }
  return target;
}

const RESTORE_HINT = 'The previous statusLine is backed up. Run wire followed by unwire to restore it.';

function describeStatusLine(statusLine: unknown, target: WireTarget): string {
  if (statusLine === undefined) return hasSavedStatusLine(target) ? `not set. ${RESTORE_HINT}` : 'not set';
  const owned = ownedEntryPath(statusLine, target);
  if (owned === null) return 'foreign';
  if (owned === target.entryPath) return 'codebuddy-hud (this install)';
  const stale = existsSync(owned) ? '' : ', missing: run wire again';
  return `codebuddy-hud (other install: ${owned}${stale})`;
}

function splitList(values: readonly string[] | undefined): string[] {
  return (values ?? [])
    .flatMap((v) => v.split(','))
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
}

const WIDTH_FLAG_RE = /^\d+$/;

/** `--width` must be a positive integer; a typo is an error rather than a silently ignored flag. */
function parseWidthFlag(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const width = WIDTH_FLAG_RE.test(raw) ? Number(raw) : 0;
  if (!Number.isSafeInteger(width) || width <= 0) throw new Error(`--width must be a positive integer (got "${raw}")`);
  return width;
}

function preview(args: readonly string[], env: NodeJS.ProcessEnv): string {
  const { values } = parseArgs({
    args: [...args],
    options: {
      preset: { type: 'string' },
      all: { type: 'boolean', default: false },
      width: { type: 'string' },
      live: { type: 'boolean', default: false },
      'no-color': { type: 'boolean', default: false },
    },
  });
  const preset = values.preset ?? null;
  if (preset !== null && !isPresetId(preset)) throw new Error(`Unknown preset "${preset}"`);
  const width = parseWidthFlag(values.width);
  return runPreview({
    preset,
    all: values.all,
    live: values.live,
    width,
    fallbackWidth: resolveTermWidth(env, process.stdout.columns),
    colorDepth: values['no-color'] ? 'none' : colorDepth(env),
    env,
    nowMs: Date.now(),
  });
}

function configure(args: readonly string[], env: NodeJS.ProcessEnv): string {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      enable: { type: 'string', multiple: true },
      disable: { type: 'string', multiple: true },
      set: { type: 'string', multiple: true },
      reset: { type: 'boolean', default: false },
      show: { type: 'boolean', default: false },
    },
  });
  if (positionals.length > 1) throw new Error('Expected at most one preset');
  const changing =
    positionals.length > 0 ||
    values.reset ||
    (values.enable ?? []).length + (values.disable ?? []).length + (values.set ?? []).length > 0;
  if (values.show && changing) throw new Error('--show cannot be combined with changes');
  if (changing) requireHudDirectory(path.dirname(hudConfigPath(env)), env);
  const config = changing
    ? configureHud(hudConfigPath(env), {
        preset: positionals[0],
        enable: splitList(values.enable),
        disable: splitList(values.disable),
        set: values.set ?? [],
        reset: values.reset,
      })
    : readHudConfig(env);
  return `${hudConfigPath(env)}\n${JSON.stringify(config, null, 2)}`;
}

function unwire(args: readonly string[], env: NodeJS.ProcessEnv): string {
  const { values } = parseArgs({ args: [...args], options: { purge: { type: 'boolean', default: false } } });
  const target = checkedTarget(env);
  const outcome = unwireStatusLine(target);
  const lines = [`statusLine ${outcome}: ${codebuddySettingsPath(env)}`];
  if (outcome === 'restore-pending') lines.push(RESTORE_HINT);
  if (outcome === 'not-owned') {
    // A foreign statusLine is active; the backup may still be needed to restore ours later.
    lines.push('Hud Home left untouched because the active statusLine is not codebuddy-hud.');
    return lines.join('\n');
  }
  const home = { cacheRoot: hudCacheRoot(env), configRoot: hudConfigRoot(env) };
  const removed = sweepHudHome(home, values.purge);
  for (const dir of removed) lines.push(`cleaned: ${dir}`);
  return lines.join('\n');
}

function readStatusLine(settingsPath: string): unknown {
  const settings = readJsonQuiet(settingsPath);
  return isRecord(settings) ? settings.statusLine : undefined;
}

/** Local, then project settings in `cwd`: either one's statusLine beats the user setting `wire` writes. */
function projectOverride(cwd: string, target: WireTarget): string[] {
  for (const name of ['settings.local.json', 'settings.json']) {
    const file = path.join(cwd, '.codebuddy', name);
    if (toComparePath(file) === toComparePath(target.settingsPath)) continue;
    const statusLine = readStatusLine(file);
    if (statusLine === undefined) continue;
    const owner = describeStatusLine(statusLine, target);
    return [`override:   ${file} sets statusLine (${owner}); CodeBuddy Code uses it in this project`];
  }
  return [];
}

function status(env: NodeJS.ProcessEnv, cwd: string): string {
  const target = wireTarget(env);
  return [
    `statusLine: ${describeStatusLine(readStatusLine(target.settingsPath), target)}`,
    ...projectOverride(cwd, target),
    `settings:   ${target.settingsPath}`,
    `entry:      ${target.entryPath}`,
    `config:     ${hudConfigPath(env)} (preset ${readHudConfig(env).preset})`,
    `cache:      ${hudCacheDir(env)}`,
  ].join('\n');
}

function run(argv: readonly string[], env: NodeJS.ProcessEnv, cwd: string): string {
  const [command, ...rest] = argv;
  if (rest.includes('--help') || rest.includes('-h')) return HELP;
  if (command === 'wire' || command === 'status') parseArgs({ args: rest, options: {} });
  switch (command) {
    case 'preview':
      return preview(rest, env);
    case 'configure':
      return configure(rest, env);
    case 'wire':
      return `statusLine ${wireStatusLine(checkedTarget(env))}: ${codebuddySettingsPath(env)}`;
    case 'unwire':
      return unwire(rest, env);
    case 'status':
      return status(env, cwd);
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      return HELP;
    default:
      throw new Error(`Unknown command "${command}"\n\n${HELP}`);
  }
}

try {
  process.stdout.write(`${run(process.argv.slice(2), process.env, process.cwd())}\n`);
} catch (error) {
  process.stderr.write(`codebuddy-hud: ${errorMessage(error)}\n`);
  process.exitCode = 1;
}
