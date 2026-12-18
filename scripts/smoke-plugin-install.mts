import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { errorMessage, isRecord } from '../src/domain/guards.ts';
import { isMainEntry } from '../src/platform/main-entry.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN_ID = 'terminal-hud@codebuddy-hud';
const STEP_TIMEOUT_MS = 120_000;
const INSTALLED_FILES: readonly string[] = ['dist/hud.mjs', 'dist/cli.mjs', 'dist/mcp.mjs', 'skills/hud/SKILL.md'];
const MCP_SERVER_KEY = 'codebuddy-hud';
const PLUGIN_MANIFEST = '.codebuddy-plugin/plugin.json';
const PLUGIN_ROOT_VAR = '${CODEBUDDY_PLUGIN_ROOT}';
// CodeBuddy Code 2.191.3 guards user settings.json with this proper-lockfile directory and treats it as stale after 10 s.
const HOST_SETTINGS_LOCK = '.settings.json.workbuddy.lock';
const HOST_LOCK_STALE_MS = 10_000;
const LOCK_POLL_MS = 200;

function runStep(command: string, args: readonly string[], env: NodeJS.ProcessEnv, input?: string): string {
  const res = spawnSync(command, args, {
    cwd: REPO_ROOT,
    env,
    input,
    encoding: 'utf8',
    timeout: STEP_TIMEOUT_MS,
    windowsHide: true,
  });
  if (res.error || res.status !== 0) {
    const detail = res.error ? res.error.message : `${res.stderr}${res.stdout}`.trim();
    throw new Error(`${command} ${args.join(' ')} failed: ${detail}`);
  }
  return res.stdout;
}

/** `codebuddy plugin list --json` may be preceded by wrapper banners; the JSON array starts at the first `[`. */
function listPlugins(listOutput: string): Record<string, unknown>[] {
  const parsed: unknown = JSON.parse(listOutput.slice(listOutput.indexOf('[')));
  if (!Array.isArray(parsed) || !parsed.every(isRecord)) throw new Error('Expected a plugin list');
  return parsed;
}

/** Age of the host's settings lock in ms, or null when no lock is held. */
function settingsLockAge(host: string): number | null {
  try {
    return Date.now() - statSync(path.join(host, HOST_SETTINGS_LOCK)).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * A host CLI process can exit without removing the settings lock. The host waits only 2 s for it,
 * so `plugin uninstall` run back-to-back fails with "Lock file is already being held" until the lock
 * turns stale. Wait for the host's own stale rule instead of racing it.
 */
function waitForHostSettingsLock(host: string): void {
  const deadline = Date.now() + HOST_LOCK_STALE_MS + 2 * LOCK_POLL_MS;
  const tick = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    const age = settingsLockAge(host);
    if (age === null || age > HOST_LOCK_STALE_MS || Date.now() >= deadline) return;
    Atomics.wait(tick, 0, 0, LOCK_POLL_MS);
  }
}

// CI once saw the plugin listed right after a successful uninstall and could not be reproduced; keep the host state.
function readIfExists(file: string): string {
  return existsSync(file) ? readFileSync(file, 'utf8').trim() : '(missing)';
}

function listIfExists(dir: string): string {
  return existsSync(dir) ? readdirSync(dir).join(', ') || '(empty)' : '(missing)';
}

/** The installed manifest's MCP server entry with the host's plugin-root variable expanded, as the host would spawn it. */
function installedMcpCommand(root: string): { command: string; args: string[] } {
  const parsed: unknown = JSON.parse(readFileSync(path.join(root, PLUGIN_MANIFEST), 'utf8'));
  const servers = isRecord(parsed) && isRecord(parsed.mcpServers) ? parsed.mcpServers : {};
  const server = servers[MCP_SERVER_KEY];
  if (!isRecord(server) || typeof server.command !== 'string' || !Array.isArray(server.args)) {
    throw new Error(`installed ${PLUGIN_MANIFEST} does not register the ${MCP_SERVER_KEY} MCP server`);
  }
  const args = server.args.map((arg: unknown) => String(arg).replaceAll(PLUGIN_ROOT_VAR, root));
  return { command: server.command === 'node' ? process.execPath : server.command, args };
}

/** Installs the plugin into a throwaway CodeBuddy config dir and exercises setup, the status line, and the MCP server. */
export function smokePluginInstall(): void {
  const home = mkdtempSync(path.join(os.tmpdir(), 'codebuddy-hud-plugin-smoke-'));
  const host = path.join(home, 'codebuddy');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CODEBUDDY_CONFIG_DIR: host,
    XDG_CACHE_HOME: path.join(home, 'cache'),
    XDG_CONFIG_HOME: path.join(home, 'config'),
    NO_COLOR: '1',
  };
  try {
    runStep('codebuddy', ['plugin', 'marketplace', 'add', './'], env);
    runStep('codebuddy', ['plugin', 'install', PLUGIN_ID], env);
    const installed = () =>
      listPlugins(runStep('codebuddy', ['plugin', 'list', '--json'], env)).find((item) => item.id === PLUGIN_ID);
    const plugin = installed();
    if (!plugin) throw new Error(`${PLUGIN_ID} is not listed after install`);
    const pkg: unknown = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
    const pkgVersion = isRecord(pkg) ? pkg.version : undefined;
    if (plugin.version !== pkgVersion) {
      throw new Error(`installed version ${String(plugin.version)} != package.json ${String(pkgVersion)}`);
    }
    const root = typeof plugin.installPath === 'string' ? plugin.installPath : '';
    for (const rel of INSTALLED_FILES) {
      if (!existsSync(path.join(root, rel))) throw new Error(`installed plugin is missing ${rel}`);
    }
    const cli = path.join(root, 'dist/cli.mjs');
    const settingsFile = path.join(host, 'settings.json');
    mkdirSync(host, { recursive: true });
    const settings: unknown = existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, 'utf8')) : {};
    if (!isRecord(settings)) throw new Error('Expected an object in the temporary settings');
    const original = { ...settings, statusLine: { type: 'command', command: 'smoke-original' } };
    writeFileSync(settingsFile, JSON.stringify(original));
    runStep(process.execPath, [cli, 'wire'], env);
    const status = runStep(process.execPath, [cli, 'status'], env);
    if (!status.includes('codebuddy-hud (this install)')) throw new Error(`wire did not take effect:\n${status}`);
    const frame = JSON.stringify({ workspace: { project_dir: home }, model: { display_name: 'Smoke' } });
    const hud = runStep(process.execPath, [path.join(root, 'dist/hud.mjs')], env, frame);
    if (!hud.startsWith('[Smoke]')) throw new Error(`status line did not render:\n${hud}`);
    const mcp = installedMcpCommand(root);
    const rpc = runStep(
      mcp.command,
      mcp.args,
      { ...env, CODEBUDDY_PLUGIN_ROOT: root, CODEBUDDY_PROJECT_DIR: home },
      ['{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"hud_status"}}', ''].join('\n'),
    );
    if (!rpc.includes('[Smoke]')) throw new Error(`hud_status did not return the frame:\n${rpc}`);
    runStep(process.execPath, [cli, 'unwire'], env);
    const restored: unknown = JSON.parse(readFileSync(settingsFile, 'utf8'));
    if (!isDeepStrictEqual(restored, original)) throw new Error('unwire did not restore the original settings');
    waitForHostSettingsLock(host);
    const uninstallOut = runStep('codebuddy', ['plugin', 'uninstall', PLUGIN_ID], env);
    const listAfter = runStep('codebuddy', ['plugin', 'list', '--json'], env);
    if (listPlugins(listAfter).some((item) => item.id === PLUGIN_ID)) {
      throw new Error(
        [
          `${PLUGIN_ID} is still listed after uninstall`,
          `uninstall output:\n${uninstallOut.trim()}`,
          `plugin list --json:\n${listAfter.trim()}`,
          `plugins/installed_plugins.json:\n${readIfExists(path.join(host, 'plugins', 'installed_plugins.json'))}`,
          `settings.json:\n${readIfExists(settingsFile)}`,
          `plugin cache versions: ${listIfExists(path.join(host, 'plugins', 'cache', 'codebuddy-hud', 'terminal-hud'))}`,
          `${HOST_SETTINGS_LOCK} age: ${settingsLockAge(host) ?? '(none)'}`,
        ].join('\n\n'),
      );
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

if (isMainEntry(import.meta.url)) {
  try {
    smokePluginInstall();
    process.stdout.write(
      '[OK] smoke:plugin installed, rendered, queried MCP, restored settings and uninstalled in isolation\n',
    );
  } catch (err) {
    process.stderr.write(`smoke:plugin failed: ${errorMessage(err)}\n`);
    process.exitCode = 1;
  }
}
