import { type HudConfig, resolveConfig } from '../domain/config.ts';
import { readJsonQuiet } from '../platform/atomic-fs.ts';
import { hudConfigPath } from '../platform/paths.ts';

/** Hot-path config read: silently falls back to defaults and never writes back. */
export function readHudConfig(env: NodeJS.ProcessEnv = process.env): HudConfig {
  return resolveConfig(readJsonQuiet(hudConfigPath(env)));
}
