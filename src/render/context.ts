import { DEFAULT_TERM_WIDTH } from '../domain/config.ts';
import { isFiniteNum, sanitizeContextUsage } from '../domain/guards.ts';
import type { StdinData, TranscriptActivity } from '../domain/types.ts';

/** Usable columns for one line; one column is kept free so the host never wraps. */
export function lineBudget(termWidth: number): number {
  return Math.max(0, Math.floor(isFiniteNum(termWidth) && termWidth > 0 ? termWidth : DEFAULT_TERM_WIDTH) - 1);
}

/**
 * Maximum rounding gap (in percentage points) between `used_percentage` and
 * `(current_usage / context_window_size) * 100` before treating the host
 * percentage as measured against a smaller auto-compact window.
 */
const COMPACT_WINDOW_GAP_PP = 1;

type ContextPctBasis = 'window' | 'compact';

export interface ContextDisplay {
  readonly pct: number;
  readonly used: number | null;
  readonly size: number | null;
  readonly pctBasis: ContextPctBasis;
}

function validUsageTotals(data: StdinData): { readonly total: number; readonly cacheRead: number } | null {
  const u = sanitizeContextUsage(data.context_window?.current_usage);
  if (u === null) return null;
  const cacheRead = u.cache_read_input_tokens ?? 0;
  const total = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + cacheRead;
  if (!isFiniteNum(total) || total <= 0) return null;
  return { total, cacheRead };
}

function exceedsCompactGap(pct: number, hostUsed: number, size: number): boolean {
  if (hostUsed >= size) return false;
  const lhs = pct * size - hostUsed * 100;
  const rhs = COMPACT_WINDOW_GAP_PP * size;
  if (isFiniteNum(lhs) && isFiniteNum(rhs)) return lhs > rhs;
  const windowPct = Math.min(100, (hostUsed / size) * 100);
  return pct - windowPct > COMPACT_WINDOW_GAP_PP;
}

/** Context fill: host percentage first, then host usage, then the transcript's last main-thread request. */
export function resolveContext(data: StdinData, activity: TranscriptActivity | null): ContextDisplay | null {
  const sizeRaw = data.context_window?.context_window_size;
  const size = isFiniteNum(sizeRaw) && sizeRaw > 0 ? sizeRaw : null;
  const hostUsed = validUsageTotals(data)?.total ?? null;
  const used = hostUsed ?? activity?.contextTokens ?? null;
  const hostPct = data.context_window?.used_percentage;
  if (isFiniteNum(hostPct)) {
    const pct = Math.max(0, Math.min(100, hostPct));
    const inRangeHostPct = hostPct >= 0 && hostPct <= 100;
    const pctBasis: ContextPctBasis =
      inRangeHostPct && hostUsed !== null && size !== null && exceedsCompactGap(pct, hostUsed, size)
        ? 'compact'
        : 'window';
    const inferredUsed = size !== null ? (pct / 100) * size : null;
    return {
      pct,
      used: used ?? (isFiniteNum(inferredUsed) ? inferredUsed : null),
      size,
      pctBasis,
    };
  }
  if (used !== null && size !== null) {
    return { pct: Math.min(100, (used / size) * 100), used, size, pctBasis: 'window' };
  }
  // Before the first turn there is no usage yet; an empty bar is more honest than hiding the row.
  if (size !== null) return { pct: 0, used: 0, size, pctBasis: 'window' };
  return null;
}

/** Prompt-cache hit rate of the latest request. */
export function resolveCacheHitPct(data: StdinData, activity: TranscriptActivity | null): number | null {
  const u = validUsageTotals(data);
  if (u !== null) {
    return (u.cacheRead / u.total) * 100;
  }
  return activity?.cacheHitPct ?? null;
}
