import { isRecord, nonEmptyStr } from '../domain/guards.ts';
import { readJsonQuiet } from '../platform/atomic-fs.ts';
import { codebuddySettingsPath } from '../platform/paths.ts';

/**
 * Reasoning effort as the user last saved it in the host settings. Stdin, env and transcript carry none,
 * so a per-process `--effort` or an in-session change is invisible here.
 */
export function readHostEffort(env: NodeJS.ProcessEnv): string | null {
  const settings = readJsonQuiet(codebuddySettingsPath(env));
  return isRecord(settings) ? (nonEmptyStr(settings.reasoningEffort) ?? null) : null;
}
