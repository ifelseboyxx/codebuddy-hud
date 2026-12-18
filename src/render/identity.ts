import path from 'node:path';

import { NARROW_WIDTH } from '../domain/config.ts';
import { fmtCredits, fmtDuration, fmtLatencyMs, fmtPct, MS_PER_SEC } from '../domain/format.ts';
import { clampNum, isFiniteNum, nonEmptyStr } from '../domain/guards.ts';
import { type EffortTier, resolveModelIdentity } from '../domain/model.ts';
import { formatRemainingPct, resolveModelQuota } from '../domain/quota.ts';
import { sanitizeTerminalLabel } from '../domain/text.ts';
import type { GitStatusInfo, HudRenderInput, StdinData, TranscriptActivity } from '../domain/types.ts';
import {
  BOLD,
  BRAND,
  colorForRemainingPct,
  colorForUsedPct,
  DANGER,
  DOT_SEP,
  MINT,
  MUTED,
  RESET,
  SEP,
  WARNING,
} from './ansi.ts';
import { lineBudget, resolveCacheHitPct, resolveContext } from './context.ts';
import { fitParts, type Part } from './pack-line.ts';

const CACHE_GOOD_PCT = 80;
const FAST_TPS = 80;
const SLOW_TPS = 30;
const TTFT_GOOD_MS = 3_000;
const TTFT_WARN_MS = 8_000;
const TTFT_BAD_MS = 15_000;
/** Higher survives longer when the identity row has to drop segments to fit. */
const PRIORITY = {
  model: 100,
  git: 80,
  contextTail: 70,
  quotaTail: 60,
  duration: 50,
  badges: 40,
  cost: 30,
  perf: 20,
} as const;

const TIER_GLYPH: Readonly<Record<EffortTier, string>> = {
  minimal: '◔',
  low: '◔',
  medium: '◑',
  high: '◕',
  xhigh: '✦',
  max: '✦',
};

// Effort is a setting, not a health signal, so tiers step through brand tints instead of warning colors.
function tierStyle(tier: EffortTier): string {
  if (tier === 'xhigh' || tier === 'max') return `${BOLD}${MINT}`;
  if (tier === 'high') return MINT;
  if (tier === 'medium') return '';
  return MUTED;
}

function formatModelSegment(data: StdinData, hostEffort: string | null): string {
  const { name, effort } = resolveModelIdentity(data, hostEffort);
  if (name.length === 0) return '';
  const nameToken = `${BRAND}${BOLD}${name}${RESET}`;
  if (effort === null) return `${BRAND}[${nameToken}${BRAND}]${RESET}`;
  const style = tierStyle(effort);
  return `${BRAND}[${nameToken} ${style}${TIER_GLYPH[effort]} ${effort}${RESET}${BRAND}]${RESET}`;
}

function formatGitInnerSuffix(info: GitStatusInfo, isNarrow: boolean): string {
  const parts: string[] = [];
  if (info.conflicted > 0) parts.push(`${DANGER}=${info.conflicted}`);
  if (!isNarrow) {
    const ab: string[] = [];
    if (info.ahead > 0) ab.push(`${MINT}↑${info.ahead}`);
    if (info.behind > 0) ab.push(`${MINT}↓${info.behind}`);
    if (ab.length > 0) parts.push(ab.join(''));
  }
  if (parts.length > 0) return ` ${parts.join(' ')}${RESET}`;
  return info.changedFiles === 0 && info.dirty ? `${MINT}*` : '';
}

function formatGitSegment(data: StdinData, info: GitStatusInfo | null, termWidth: number): string {
  const dir = nonEmptyStr(data.workspace?.current_dir) ?? nonEmptyStr(data.cwd) ?? '';
  const dirName = dir.length > 0 ? sanitizeTerminalLabel(path.basename(dir.replace(/[\\/]+$/, ''))) : '';
  const items: string[] = [];
  if (dirName.length > 0) items.push(`${BOLD}${dirName}${RESET}`);
  const branch = info !== null ? sanitizeTerminalLabel(info.branch) : '';
  if (info !== null && branch.length > 0) {
    const isNarrow = termWidth < NARROW_WIDTH;
    items.push(`${MUTED}git:(${BRAND}${branch}${formatGitInnerSuffix(info, isNarrow)}${MUTED})${RESET}`);
    if (info.changedFiles > 0) items.push(`${info.changedFiles}${MUTED}f${RESET}`);
    if (!isNarrow) {
      // Deletions are not a danger, so they stay neutral; red is reserved for failures.
      if (info.diffAdded > 0) items.push(`${BRAND}+${info.diffAdded}${RESET}`);
      if (info.diffDeleted > 0) items.push(`${MUTED}-${info.diffDeleted}${RESET}`);
    }
  }
  return items.join(' ');
}

function formatBadges(data: StdinData, activity: TranscriptActivity | null): string[] {
  const badges: string[] = [];
  const agents = activity?.agents ?? [];
  if (agents.length > 0) {
    const running = agents.filter((a) => a.status === 'running').length;
    badges.push(`${MUTED}Agents ${running > 0 ? MINT : MUTED}${running}${MUTED}/${agents.length}${RESET}`);
  }
  const team = data.team;
  if (team) {
    const active = team.active_members > 0 ? MINT : MUTED;
    badges.push(
      `${MUTED}Team${RESET} ${sanitizeTerminalLabel(team.name)} ${active}${team.active_members}${MUTED}/${team.total_members}${RESET}`,
    );
  }
  if ((activity?.compactions ?? 0) > 0) badges.push(`${MUTED}[cmp:${activity?.compactions ?? 0}]${RESET}`);
  const cacheDrop = activity?.cacheDropPp ?? null;
  if (cacheDrop !== null) badges.push(`${BOLD}${DANGER}[! Cache -${cacheDrop}pp]${RESET}`);
  return badges;
}

// The host hard-codes `cost.total_cost_usd` to 0, so spend comes from the transcript's billed credits.
function formatCreditsSegment(activity: TranscriptActivity | null): string {
  const credits = activity?.credits ?? null;
  return credits === null ? '' : `${MUTED}Credits ${MINT}${fmtCredits(credits)}${RESET}`;
}

function ttftColor(ms: number): string {
  if (ms <= TTFT_GOOD_MS) return MINT;
  if (ms <= TTFT_WARN_MS) return '';
  return ms <= TTFT_BAD_MS ? WARNING : DANGER;
}

function formatPerf(data: StdinData, activity: TranscriptActivity | null): string {
  const segs: string[] = [];
  const tps = activity?.decodeTokensPerSec ?? null;
  if (tps !== null) {
    const color = tps >= FAST_TPS ? MINT : tps < SLOW_TPS ? WARNING : '';
    segs.push(`${color}${tps.toFixed(1)}${RESET} ${MUTED}token/s${RESET}`);
  }
  const ttft = activity?.ttftMs ?? null;
  if (ttft !== null) segs.push(`${MUTED}TTFT${RESET} ${ttftColor(ttft)}${fmtLatencyMs(ttft)}${RESET}`);
  const cache = resolveCacheHitPct(data, activity);
  if (cache !== null) {
    const anomaly = (activity?.cacheDropPp ?? null) !== null;
    // Red is reserved for an anomalous drop, so a merely low rate never reads as an alert.
    const color = anomaly ? DANGER : cache >= CACHE_GOOD_PCT ? MINT : WARNING;
    segs.push(`${MUTED}Cache ${color}${Math.round(clampNum(cache, 0, 100))}%${anomaly ? '!' : ''}${RESET}`);
  }
  return segs.join(DOT_SEP);
}

/** `zen` folds context and the model quota into the identity row when the usage row is off. */
function foldedUsageTails(input: HudRenderInput): Part[] {
  const { data, config, activity } = input;
  const tails: Part[] = [];
  const ctx = config.segments.context ? resolveContext(data, activity) : null;
  if (ctx !== null) {
    tails.push({
      text: `${BRAND}Ctx ${colorForUsedPct(ctx.pct)}${BOLD}${fmtPct(ctx.pct)}${RESET}`,
      priority: PRIORITY.contextTail,
    });
  }
  const quota = config.segments.quota
    ? resolveModelQuota(data, activity?.modelQuota ?? null, input.nowMs / MS_PER_SEC)
    : null;
  if (quota !== null) {
    const pct = formatRemainingPct(quota.remainingPct).text;
    tails.push({
      text: `${BRAND}Quota ${colorForRemainingPct(quota.remainingPct)}${pct}${RESET}`,
      priority: PRIORITY.quotaTail,
    });
  }
  return tails;
}

export function buildIdentityLine(input: HudRenderInput): string {
  const { data, config, activity } = input;
  const seg = config.segments;
  const parts: Part[] = [];
  if (seg.model) parts.push({ text: formatModelSegment(data, input.effort), priority: PRIORITY.model });
  if (seg.git) parts.push({ text: formatGitSegment(data, input.git, input.termWidth), priority: PRIORITY.git });
  if (!config.lines.includes('usage')) parts.push(...foldedUsageTails(input));
  const durationMs = data.cost?.total_duration_ms;
  if (seg.duration && isFiniteNum(durationMs) && durationMs > 0) {
    parts.push({
      text: `${MUTED}◷${RESET} ${fmtDuration(durationMs / MS_PER_SEC)}`,
      priority: PRIORITY.duration,
    });
  }
  if (seg.badges) parts.push(...formatBadges(data, activity).map((text) => ({ text, priority: PRIORITY.badges })));
  if (seg.cost) parts.push({ text: formatCreditsSegment(activity), priority: PRIORITY.cost });
  if (seg.perf) parts.push({ text: formatPerf(data, activity), priority: PRIORITY.perf });
  return fitParts('', SEP, parts, lineBudget(input.termWidth));
}
