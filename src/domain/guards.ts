export const NODE_RANGE_LABEL: string = '^22.20.0 || >=24.0.0';
export const CODEBUDDY_HUD_VERSION: string = '0.1.1';

const NODE_LTS_MAJOR = 22;
const NODE_LTS_MIN_MINOR = 20;
const NODE_CURRENT_MIN_MAJOR = 24;

export function isSupportedNodeVersion(version: string): boolean {
  const [rawMajor = 0, rawMinor = 0] = String(version)
    .split('.')
    .map((part) => Number.parseInt(part, 10));
  const major = Number.isFinite(rawMajor) ? rawMajor : 0;
  const minor = Number.isFinite(rawMinor) ? rawMinor : 0;
  return (major === NODE_LTS_MAJOR && minor >= NODE_LTS_MIN_MINOR) || major >= NODE_CURRENT_MIN_MAJOR;
}

export function getErrCode(err: unknown): string | undefined {
  return err && typeof err === 'object' && 'code' in err && typeof err.code === 'string' ? err.code : undefined;
}

/** Message of a thrown value, which may not be an `Error`. */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function isFiniteNum(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function nonEmptyStr(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isArrayOf<T>(value: unknown, isItem: (item: unknown) => item is T): value is T[] {
  return Array.isArray(value) && value.every((item) => isItem(item));
}

/** Transcript keys can name inherited properties, including the __proto__ setter. */
export function dictionary<T>(entries?: Record<string, T>): Record<string, T> {
  return Object.assign(Object.create(null) as Record<string, T>, entries);
}

export function isRecordOf<T>(value: unknown, isItem: (item: unknown) => item is T): value is Record<string, T> {
  return isRecord(value) && Object.values(value).every((item) => isItem(item));
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined;
}

export function clampNum(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function posInt(value: unknown): number {
  return isFiniteNum(value) && value > 0 ? Math.trunc(value) : 0;
}

export function sanitizeContextUsage(value: unknown): {
  readonly input_tokens?: number;
  readonly output_tokens?: number;
  readonly cache_creation_input_tokens?: number;
  readonly cache_read_input_tokens?: number;
} | null {
  if (!isRecord(value)) return null;
  const input = isFiniteNum(value.input_tokens) ? value.input_tokens : undefined;
  const output = isFiniteNum(value.output_tokens) ? value.output_tokens : undefined;
  const cacheCreation = isFiniteNum(value.cache_creation_input_tokens) ? value.cache_creation_input_tokens : undefined;
  const cacheRead = isFiniteNum(value.cache_read_input_tokens) ? value.cache_read_input_tokens : undefined;
  if (
    (input !== undefined && input < 0) ||
    (output !== undefined && output < 0) ||
    (cacheCreation !== undefined && cacheCreation < 0) ||
    (cacheRead !== undefined && cacheRead < 0) ||
    !isFiniteNum((input ?? 0) + (cacheCreation ?? 0) + (cacheRead ?? 0))
  ) {
    return null;
  }
  return {
    input_tokens: input,
    output_tokens: output,
    cache_creation_input_tokens: cacheCreation,
    cache_read_input_tokens: cacheRead,
  };
}
