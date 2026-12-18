import { fmtCountdown, fmtPct, fmtTokens, MS_PER_SEC } from '../domain/format.ts';
import { formatRemainingPct, type QuotaDisplay, resolveModelQuota } from '../domain/quota.ts';
import type { HudRenderInput } from '../domain/types.ts';
import {
  BOLD,
  BRAND,
  colorForRemainingPct,
  colorForUsedPct,
  MUTED,
  renderBar,
  RESET,
  SEP,
  truncateToWidth,
  visibleLen,
} from './ansi.ts';
import { lineBudget, resolveContext } from './context.ts';

function formatContext(input: HudRenderInput, withCapacity: boolean): string {
  const ctx = resolveContext(input.data, input.activity);
  if (ctx === null) return '';
  const pct = `${colorForUsedPct(ctx.pct)}${BOLD}${fmtPct(ctx.pct)}${RESET}`;
  const basis = ctx.pctBasis === 'compact' ? 'compact ' : '';
  const cap =
    withCapacity && ctx.used !== null && ctx.size !== null
      ? ` ${MUTED}${basis}(${fmtTokens(ctx.used)}/${fmtTokens(ctx.size)})${RESET}`
      : '';
  return `${BRAND}Context${RESET} ${renderBar(ctx.pct)} ${pct}${cap}`;
}

function formatQuota(q: QuotaDisplay, withReset: boolean): string {
  const { text, isFull } = formatRemainingPct(q.remainingPct);
  const reset = q.expired
    ? ` ${MUTED}(reset)${RESET}`
    : withReset && !isFull && q.remainingSec !== null && q.remainingSec > 0
      ? ` ${MUTED}(${fmtCountdown(q.remainingSec)})${RESET}`
      : '';
  return `${BRAND}Quota:${RESET} ${colorForRemainingPct(q.remainingPct)}${BOLD}${text}${RESET} ${MUTED}left${RESET}${reset}`;
}

/** Degrades in steps until it fits: drop the context capacity, then the quota reset countdown. */
export function buildUsageLine(input: HudRenderInput): string {
  const { config } = input;
  const budget = lineBudget(input.termWidth);
  const quota = config.segments.quota
    ? resolveModelQuota(input.data, input.activity?.modelQuota ?? null, input.nowMs / MS_PER_SEC)
    : null;
  const steps: ReadonlyArray<{ cap: boolean; reset: boolean }> = [
    { cap: true, reset: true },
    { cap: false, reset: true },
    { cap: false, reset: false },
  ];

  let line = '';
  for (const step of steps) {
    const items: string[] = [];
    if (config.segments.context) {
      const ctx = formatContext(input, step.cap);
      if (ctx.length > 0) items.push(ctx);
    }
    if (quota !== null) items.push(formatQuota(quota, step.reset));
    line = items.join(SEP);
    if (visibleLen(line) <= budget) return line;
  }
  return truncateToWidth(line, budget);
}
