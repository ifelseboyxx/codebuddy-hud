import { createHash } from 'node:crypto';

const CACHE_KEY_HEX_LEN = 16;
const KEY_PATTERN = `[a-f0-9]{${CACHE_KEY_HEX_LEN}}`;
export const CACHE_NAME: RegExp = new RegExp(`^(?:git|transcript)-${KEY_PATTERN}\\.json$`);
export const FRAME_NAME: RegExp = new RegExp(`^${KEY_PATTERN}\\.json$`);

/** Stable, filename-safe key for a per-path Hud Home cache file. */
export function cacheKey(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, CACHE_KEY_HEX_LEN);
}
