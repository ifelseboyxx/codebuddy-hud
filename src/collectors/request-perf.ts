import { MS_PER_SEC } from '../domain/format.ts';
import { clampNum, dictionary, isFiniteNum, isRecord, isRecordOf, nonEmptyStr, posInt } from '../domain/guards.ts';
import type { ModelQuota } from '../domain/types.ts';

const CACHE_ANOMALY_MIN_INPUT_TOKENS = 10_000;
const CACHE_ANOMALY_DROP_PP = 25;
// Prompt caches expire after a few idle minutes; a drop after a longer pause is expiry, not an anomaly.
const CACHE_ANOMALY_MAX_IDLE_MS = 5 * 60 * 1000;
const DECODE_MIN_DURATION_MS = 200;
const DECODE_MIN_TOKENS = 16;
const MAX_VALID_EPOCH_SEC = 10_000_000_000;

/** One main-thread API request's prompt, deduplicated by the host's per-request message id. */
interface RequestSample {
  readonly cachedTokens: number;
  readonly inputTokens: number;
  readonly model: string | null;
  readonly atMs: number;
}

/** JSON-serializable per-request usage folded from `providerData.rawUsage`, part of the persisted parser state. */
export interface RequestPerfState {
  requestIds: Record<string, true>;
  contextTokens: number | null;
  cacheHitPct: number | null;
  credits: number | null;
  modelQuota: ModelQuota | null;
  ttftMs: number | null;
  decodeTokensPerSec: number | null;
  last: RequestSample | null;
  prev: RequestSample | null;
}

export function emptyRequestPerf(): RequestPerfState {
  return {
    requestIds: dictionary(),
    contextTokens: null,
    cacheHitPct: null,
    credits: null,
    modelQuota: null,
    ttftMs: null,
    decodeTokensPerSec: null,
    last: null,
    prev: null,
  };
}

const isNullableNum = (value: unknown): value is number | null => value === null || isFiniteNum(value);
const isNullableStr = (value: unknown): value is string | null => value === null || typeof value === 'string';

function isSample(value: unknown): value is RequestSample {
  return (
    isRecord(value) &&
    isFiniteNum(value.cachedTokens) &&
    Number.isInteger(value.cachedTokens) &&
    isFiniteNum(value.inputTokens) &&
    Number.isInteger(value.inputTokens) &&
    value.cachedTokens >= 0 &&
    value.cachedTokens <= value.inputTokens &&
    isNullableStr(value.model) &&
    isFiniteNum(value.atMs)
  );
}

function isCachedQuota(value: unknown): value is ModelQuota {
  return (
    isRecord(value) && typeof value.model === 'string' && isFiniteNum(value.usedPct) && isNullableNum(value.resetsAtSec)
  );
}

/** Parses the persisted perf state; any field of the wrong shape rejects it, so the transcript is rescanned. */
export function parseRequestPerf(raw: unknown): RequestPerfState | null {
  if (!isRecord(raw)) return null;
  const { requestIds, contextTokens, cacheHitPct, credits, modelQuota, ttftMs, decodeTokensPerSec, last, prev } = raw;
  if (
    !isRecordOf(requestIds, (value): value is true => value === true) ||
    !isNullableNum(contextTokens) ||
    !isNullableNum(cacheHitPct) ||
    !isNullableNum(credits) ||
    !(modelQuota === null || isCachedQuota(modelQuota)) ||
    !isNullableNum(ttftMs) ||
    !isNullableNum(decodeTokensPerSec) ||
    !(last === null || isSample(last)) ||
    !(prev === null || isSample(prev))
  ) {
    return null;
  }
  return {
    requestIds: dictionary(requestIds),
    contextTokens,
    cacheHitPct,
    credits,
    modelQuota,
    ttftMs,
    decodeTokensPerSec,
    last,
    prev,
  };
}

function parseQuota(raw: unknown): ModelQuota | null {
  if (!isRecord(raw)) return null;
  const model = nonEmptyStr(raw.model);
  const used = raw.percent;
  if (model === undefined || !isFiniteNum(used)) return null;
  const resetRaw = typeof raw.reset_at === 'string' ? Number(raw.reset_at) : raw.reset_at;
  const resetsAtSec = isFiniteNum(resetRaw) && resetRaw > 0 && resetRaw <= MAX_VALID_EPOCH_SEC ? resetRaw : null;
  return { model, usedPct: clampNum(used, 0, 100), resetsAtSec };
}

/** The host reports cache reads under whichever name its upstream API used; the largest is the real one. */
function cachedTokens(rawUsage: Record<string, unknown>): number {
  const details = isRecord(rawUsage.prompt_tokens_details) ? rawUsage.prompt_tokens_details : {};
  return Math.max(
    posInt(rawUsage.cache_read_input_tokens),
    posInt(details.cached_tokens),
    posInt(rawUsage.prompt_cache_hit_tokens),
  );
}

/**
 * Folds the host-measured timing of a request's last successful model call (`rawUsage.model_calls[]`):
 * TTFT as reported, decode speed as output tokens over the time after the first token.
 */
function recordModelCalls(perf: RequestPerfState, rawUsage: Record<string, unknown>): void {
  const calls: readonly unknown[] = Array.isArray(rawUsage.model_calls) ? rawUsage.model_calls : [];
  const call = calls.findLast((c): c is Record<string, unknown> => isRecord(c) && c.result === 'success');
  const ttft = call?.time_to_first_token_ms;
  const duration = call?.duration_ms;
  if (!isFiniteNum(ttft) || ttft < 0 || !isFiniteNum(duration)) {
    perf.ttftMs = null;
    perf.decodeTokensPerSec = null;
    return;
  }
  const decodeMs = duration - ttft;
  const outputTokens = posInt(call?.output_tokens);
  perf.ttftMs = ttft;
  perf.decodeTokensPerSec =
    decodeMs >= DECODE_MIN_DURATION_MS && outputTokens >= DECODE_MIN_TOKENS
      ? outputTokens / (decodeMs / MS_PER_SEC)
      : null;
}

/** Folds the first entry of each main-thread request that carries `providerData.rawUsage`. */
export function recordUsage(perf: RequestPerfState, provider: Record<string, unknown>, atMs: number): void {
  const raw = isRecord(provider.rawUsage) ? provider.rawUsage : null;
  const id = nonEmptyStr(provider.messageId);
  if (raw === null || id === undefined || provider.isSubAgent === true || perf.requestIds[id]) return;
  perf.requestIds[id] = true;
  const credit = raw.credit;
  if (isFiniteNum(credit) && credit >= 0) perf.credits = (perf.credits ?? 0) + credit;
  perf.modelQuota = parseQuota(raw.quota) ?? perf.modelQuota;
  recordModelCalls(perf, raw);
  const prompt = posInt(raw.prompt_tokens);
  if (prompt <= 0) {
    resetRequestBaseline(perf);
    return;
  }
  const cached = Math.min(prompt, cachedTokens(raw));
  perf.contextTokens = prompt;
  perf.cacheHitPct = (cached / prompt) * 100;
  perf.prev = perf.last;
  perf.last = {
    cachedTokens: cached,
    inputTokens: prompt,
    model: nonEmptyStr(provider.requestModelId) ?? nonEmptyStr(provider.model) ?? null,
    atMs,
  };
}

/** Sub-agent spend lands in the parent transcript as one `credit-usage` entry per billed stage. */
export function addStageCredit(perf: RequestPerfState, credit: unknown): void {
  if (isFiniteNum(credit) && credit > 0) perf.credits = (perf.credits ?? 0) + credit;
}

/** A compaction rewrites the prompt: its size is unknown until the next request, which legitimately misses the cache. */
export function resetRequestBaseline(perf: RequestPerfState): void {
  perf.contextTokens = null;
  perf.cacheHitPct = null;
  perf.last = null;
  perf.prev = null;
}

/**
 * Percentage-point drop in prompt-cache hits between consecutive same-model requests, when it is large,
 * both prompts are big enough to be cached, and the gap is within the cache TTL; otherwise `null`.
 */
export function cacheAnomalyDropPp(perf: RequestPerfState): number | null {
  const { last, prev } = perf;
  if (last === null || prev === null) return null;
  if (last.inputTokens < CACHE_ANOMALY_MIN_INPUT_TOKENS || prev.inputTokens < CACHE_ANOMALY_MIN_INPUT_TOKENS) {
    return null;
  }
  if (last.model === null || last.model !== prev.model) return null;
  const idleMs = last.atMs - prev.atMs;
  if (idleMs < 0 || idleMs > CACHE_ANOMALY_MAX_IDLE_MS) return null;
  // Compare the exact ratios before rounding. 28% minus 3% can exceed 25 in floating point.
  const numerator =
    (BigInt(prev.cachedTokens) * BigInt(last.inputTokens) - BigInt(last.cachedTokens) * BigInt(prev.inputTokens)) *
    100n;
  const denominator = BigInt(prev.inputTokens) * BigInt(last.inputTokens);
  if (numerator <= BigInt(CACHE_ANOMALY_DROP_PP) * denominator) return null;
  return Number((numerator + denominator / 2n) / denominator);
}
