import { clampNum, isFiniteNum, nonEmptyStr } from './guards.ts';
import type { ModelQuota, StdinData } from './types.ts';

const FULL_QUOTA_PCT_THRESHOLD = 99.995;

export interface QuotaDisplay {
  readonly remainingPct: number;
  readonly remainingSec: number | null;
  readonly expired: boolean;
}

/**
 * The session model's quota, or `null` when none was reported or it belongs to another model
 * (the latest report outlives a mid-session model switch).
 */
export function resolveModelQuota(data: StdinData, quota: ModelQuota | null, nowSec: number): QuotaDisplay | null {
  if (quota === null) return null;
  const modelId = nonEmptyStr(data.model?.id);
  if (modelId !== undefined && modelId !== quota.model) return null;
  const resetSec = quota.resetsAtSec;
  const expired = resetSec !== null && resetSec <= nowSec;
  return {
    remainingPct: expired ? 100 : 100 - clampNum(quota.usedPct, 0, 100),
    remainingSec: resetSec === null ? null : expired ? 0 : Math.floor(resetSec - nowSec),
    expired,
  };
}

export function formatRemainingPct(pct: number): { readonly text: string; readonly isFull: boolean } {
  const clamped = isFiniteNum(pct) ? clampNum(pct, 0, 100) : 0;
  if (clamped >= FULL_QUOTA_PCT_THRESHOLD) return { text: '100%', isFull: true };
  if (clamped >= 99) return { text: '99%', isFull: false };
  if (clamped > 0 && clamped < 1) return { text: '<1%', isFull: false };
  return { text: `${Math.round(clamped)}%`, isFull: false };
}
