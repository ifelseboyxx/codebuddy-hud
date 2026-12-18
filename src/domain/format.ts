import { isFiniteNum } from './guards.ts';

export const MS_PER_SEC = 1000;
const SEC_PER_MIN = 60;
const SEC_PER_HOUR = 3_600;
const SEC_PER_DAY = 86_400;

/** Session elapsed time: `45s`, `12m`, `1h 5m`. */
export function fmtDuration(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec));
  if (sec < SEC_PER_MIN) return `${sec}s`;
  if (sec < SEC_PER_HOUR) return `${Math.floor(sec / SEC_PER_MIN)}m`;
  const hours = Math.floor(sec / SEC_PER_HOUR);
  const mins = Math.floor((sec % SEC_PER_HOUR) / SEC_PER_MIN);
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

/** Compact countdown: `45m`, `3h14m`, `4d6h`. */
export function fmtCountdown(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec));
  if (sec < SEC_PER_HOUR) return `${Math.max(1, Math.ceil(sec / SEC_PER_MIN))}m`;
  if (sec < SEC_PER_DAY) {
    const hours = Math.floor(sec / SEC_PER_HOUR);
    const mins = Math.floor((sec % SEC_PER_HOUR) / SEC_PER_MIN);
    return mins > 0 ? `${hours}h${mins}m` : `${hours}h`;
  }
  const days = Math.floor(sec / SEC_PER_DAY);
  const hours = Math.floor((sec % SEC_PER_DAY) / SEC_PER_HOUR);
  return hours > 0 ? `${days}d${hours}h` : `${days}d`;
}

/** Token counts: `812`, `68k`, `1.2M`. */
export function fmtTokens(tokens: number): string {
  if (!isFiniteNum(tokens) || tokens < 0) return '0';
  if (tokens < 1_000) return String(Math.round(tokens));
  if (tokens < 1_000_000) return `${Math.round(tokens / 1_000)}k`;
  const millions = tokens / 1_000_000;
  return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
}

export function fmtPct(pct: number): string {
  return pct > 0 && pct < 1 ? `${pct.toFixed(1)}%` : `${Math.round(pct)}%`;
}

/** Credits at the host's own two-decimal precision without trailing zeros: `12.4`, `0.45`, `0`. */
export function fmtCredits(amount: number): string {
  return String(Number(Math.max(0, amount).toFixed(2)));
}

/** Request latency, as in codex-hud and agy-hud: `850ms`, `1.6s`, `2m5s`. */
export function fmtLatencyMs(ms: number): string {
  if (!isFiniteNum(ms) || ms < 0) return '0ms';
  if (ms < 999.5) return `${Math.max(1, Math.round(ms))}ms`;
  const sec = ms / MS_PER_SEC;
  if (sec < 59.95) return `${sec.toFixed(1).replace(/\.0$/, '')}s`;
  const total = Math.round(sec);
  const mins = Math.floor(total / SEC_PER_MIN);
  const rem = total % SEC_PER_MIN;
  return rem > 0 ? `${mins}m${rem}s` : `${mins}m`;
}
