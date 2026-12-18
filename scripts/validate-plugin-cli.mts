import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { errorMessage, isRecord } from '../src/domain/guards.ts';
import { isMainEntry } from '../src/platform/main-entry.ts';

const VALIDATE_TIMEOUT_MS = 60_000;
const VALIDATE_MAX_BUFFER = 4 * 1024 * 1024;
/**
 * The plugin manifest and its marketplace catalog. The validator picks the marketplace when given the plugin
 * directory, so each manifest is passed by path.
 */
export const PLUGIN_VALIDATE_TARGETS: readonly string[] = [
  '.codebuddy-plugin/plugin.json',
  '.codebuddy-plugin/marketplace.json',
];
// `plugin.json` is the single version source (PKG-02); a second copy in the marketplace entry would drift.
const ACCEPTED_WARNING_PATHS: ReadonlySet<string> = new Set(['plugins[0].version']);
const JSON_REPORT_START_RE = /^\{/m;

function textField(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function formatIssues(target: string, kind: string, issues: unknown): string[] {
  if (!Array.isArray(issues)) return [];
  return issues.flatMap((raw: unknown) => {
    const issue = isRecord(raw) ? raw : {};
    const where = textField(issue.path, '(root)');
    if (kind === 'warning' && ACCEPTED_WARNING_PATHS.has(where)) return [];
    return [`[${kind}] ${target} ${where}: ${textField(issue.message, 'validation issue')}`];
  });
}

/**
 * Evaluates `codebuddy plugin validate` output. The command exits 0 even on failure and prints its JSON report
 * only on success, after a human-readable summary; any warning outside the accepted set fails.
 */
export function evaluateCodebuddyPluginValidationReport(stdout: string, target: string): string[] {
  const start = JSON_REPORT_START_RE.exec(stdout)?.index;
  if (start === undefined) {
    const summary = stdout.trim().split('\n').slice(-6).join(' | ');
    return [`codebuddy plugin validate (${target}) failed: ${summary || 'no output'}`];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.slice(start));
  } catch (err) {
    return [`codebuddy plugin validate (${target}) produced invalid JSON: ${errorMessage(err)}`];
  }
  if (!isRecord(parsed)) return [`codebuddy plugin validate (${target}) expected a top-level JSON object`];
  const errors = [...formatIssues(target, 'error', parsed.errors), ...formatIssues(target, 'warning', parsed.warnings)];
  if (parsed.valid !== true && errors.length === 0) {
    errors.push(`codebuddy plugin validate (${target}) reported failure without details`);
  }
  return errors;
}

export function runOfficialPluginValidate(
  rootDir: string = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
): number {
  const errors: string[] = [];
  // The validator needs no account; an empty config dir keeps it away from the user's own.
  const configDir = mkdtempSync(path.join(os.tmpdir(), 'codebuddy-hud-validate-'));
  try {
    for (const target of PLUGIN_VALIDATE_TARGETS) {
      const res = spawnSync('codebuddy', ['plugin', 'validate', target], {
        cwd: rootDir,
        env: { ...process.env, CODEBUDDY_CONFIG_DIR: configDir },
        encoding: 'utf8',
        timeout: VALIDATE_TIMEOUT_MS,
        maxBuffer: VALIDATE_MAX_BUFFER,
        windowsHide: true,
      });
      if (res.error) {
        errors.push(`failed to invoke codebuddy for ${target}: ${res.error.message}`);
        continue;
      }
      errors.push(...evaluateCodebuddyPluginValidationReport(res.stdout ?? '', target));
    }
  } finally {
    rmSync(configDir, { recursive: true, force: true });
  }
  if (errors.length > 0) {
    process.stderr.write(`validate:plugin failed:\n${errors.map((err) => `  - ${err}`).join('\n')}\n`);
    return 1;
  }
  process.stdout.write('[OK] validate:plugin passed (codebuddy plugin validate, warnings fail)\n');
  return 0;
}

if (isMainEntry(import.meta.url)) {
  process.exitCode = runOfficialPluginValidate();
}
