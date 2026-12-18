import fs from 'node:fs';
import path from 'node:path';

import { requireDirectoryIfPresent } from '../platform/atomic-fs.ts';
import { CACHE_NAME, FRAME_NAME } from '../platform/cache-key.ts';
import { HUD_DIR_NAME } from '../platform/paths.ts';

export interface HudHome {
  readonly cacheRoot: string;
  readonly configRoot: string;
}

function removeFiles(dir: string, names: RegExp): boolean {
  if (!fs.existsSync(dir)) return false;
  let removed = false;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!names.test(entry.name) || !entry.isFile()) continue;
    fs.unlinkSync(path.join(dir, entry.name));
    removed = true;
  }
  if (fs.readdirSync(dir).length === 0) {
    fs.rmdirSync(dir);
    removed = true;
  }
  return removed;
}

export function checkHudHome(home: HudHome): void {
  const cache = path.join(home.cacheRoot, HUD_DIR_NAME);
  requireDirectoryIfPresent(cache);
  requireDirectoryIfPresent(path.join(cache, 'frames'));
  requireDirectoryIfPresent(path.join(home.configRoot, HUD_DIR_NAME));
}

export function sweepHudHome(home: HudHome, purge: boolean): string[] {
  checkHudHome(home);
  const cache = path.join(home.cacheRoot, HUD_DIR_NAME);
  const config = path.join(home.configRoot, HUD_DIR_NAME);
  const removed = new Set<string>();
  const frames = removeFiles(path.join(cache, 'frames'), FRAME_NAME);
  if (removeFiles(cache, CACHE_NAME) || frames) removed.add(cache);
  if (purge && removeFiles(config, /^config\.json$/)) removed.add(config);
  return [...removed];
}
