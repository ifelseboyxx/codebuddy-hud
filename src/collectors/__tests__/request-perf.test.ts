import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { resolveModelQuota } from '../../domain/quota.ts';
import { emptyParserState } from '../parser-state.ts';
import { toActivity, TranscriptParser } from '../transcript-parser.ts';

const T0 = 1_797_600_000_000;
const MODEL = 'glm-5.4';

interface CallOptions {
  readonly ttft: number;
  readonly duration: number;
  readonly output: number;
  readonly result?: string;
}

function modelCall(opts: CallOptions): Record<string, unknown> {
  return {
    attempt_no: 1,
    result: opts.result ?? 'success',
    time_to_first_token_ms: opts.ttft,
    duration_ms: opts.duration,
    output_tokens: opts.output,
  };
}

interface RequestOptions {
  readonly prompt?: number;
  readonly cached?: number;
  readonly model?: string;
  readonly quota?: { model: string; percent: number };
  readonly calls?: readonly Record<string, unknown>[];
}

/** One assistant entry carrying the request's `rawUsage`, as the host logs the first entry of each request. */
function request(id: string, ms: number, opts: RequestOptions = {}): string {
  return JSON.stringify({
    type: 'message',
    role: 'assistant',
    timestamp: T0 + ms,
    providerData: {
      messageId: id,
      requestModelId: opts.model ?? MODEL,
      rawUsage: {
        quota: opts.quota,
        prompt_tokens: opts.prompt ?? 50_000,
        prompt_tokens_details: { cached_tokens: opts.cached ?? 45_000 },
        cache_read_input_tokens: 0,
        model_calls: opts.calls ?? [modelCall({ ttft: 900, duration: 2_900, output: 400 })],
      },
    },
  });
}

function parse(lines: readonly string[]): ReturnType<typeof toActivity> {
  const parser = new TranscriptParser(emptyParserState(), T0 + 3_600_000);
  for (const line of lines) parser.line(line);
  return toActivity(parser.state);
}

void describe('time to first token and decode speed', () => {
  void it('reads TTFT and output tokens over the time after the first token from the last successful call', () => {
    const activity = parse([
      request('m1', 0, {
        calls: [
          modelCall({ ttft: 5_000, duration: 6_000, output: 10, result: 'error' }),
          modelCall({ ttft: 900, duration: 2_900, output: 400 }),
        ],
      }),
    ]);
    assert.equal(activity.ttftMs, 900);
    assert.equal(activity.decodeTokensPerSec, 200);
  });

  void it('reports TTFT without a speed when the sample is too short to be meaningful', () => {
    const activity = parse([request('m1', 0, { calls: [modelCall({ ttft: 3_003, duration: 3_172, output: 53 })] })]);
    assert.equal(activity.ttftMs, 3_003);
    assert.equal(activity.decodeTokensPerSec, null);
  });

  void it('clears both instead of showing a stale value when the latest request has no successful call', () => {
    const activity = parse([request('m1', 0), request('m2', 1_000, { calls: [] })]);
    assert.equal(activity.ttftMs, null);
    assert.equal(activity.decodeTokensPerSec, null);
  });
});

void it('matches the full model ID when two quota models share a long prefix', () => {
  const prefix = 'a'.repeat(64);
  const model = `${prefix}1`;
  const { modelQuota } = parse([request('m1', 0, { model, quota: { model, percent: 3 } })]);
  assert.equal(resolveModelQuota({ model: { id: model } }, modelQuota, 0)?.remainingPct, 97);
  assert.equal(resolveModelQuota({ model: { id: `${prefix}2` } }, modelQuota, 0), null);
});

void describe('cache hit rate', () => {
  void it('uses the largest cache-read count the host reports under any name', () => {
    assert.equal(parse([request('m1', 0, { prompt: 40_000, cached: 30_000 })]).cacheHitPct, 75);
  });

  void it('counts each request once even when several entries repeat its usage', () => {
    const activity = parse([request('m1', 0, { cached: 49_000 }), request('m1', 100, { cached: 0 })]);
    assert.equal(activity.cacheHitPct, 98);
  });
});

void describe('prompt-cache anomaly', () => {
  void it('flags a large same-model drop between consecutive requests', () => {
    const activity = parse([request('m1', 0, { cached: 47_500 }), request('m2', 30_000, { cached: 10_000 })]);
    assert.equal(activity.cacheDropPp, 75);
  });

  void it('does not flag a steady rate', () => {
    assert.equal(parse([request('m1', 0), request('m2', 30_000)]).cacheDropPp, null);
  });

  void it('does not flag small prompts, model switches, idle expiry, or a compaction in between', () => {
    const drop = (first: RequestOptions, second: RequestOptions, gapMs = 30_000, between: string[] = []): unknown =>
      parse([
        request('m1', 0, { cached: 47_500, ...first }),
        ...between,
        request('m2', gapMs, { cached: 0, ...second }),
      ]).cacheDropPp;
    assert.equal(drop({}, {}), 95);
    assert.equal(drop({ prompt: 5_000, cached: 4_750 }, { prompt: 5_000 }), null);
    assert.equal(drop({}, { model: 'hy4std' }), null);
    assert.equal(drop({}, {}, 6 * 60_000), null);
    const compacted = JSON.stringify({
      type: 'message',
      role: 'user',
      timestamp: T0 + 10_000,
      providerData: { isCompacted: true, compactionId: 'cmp_1' },
    });
    assert.equal(drop({}, {}, 30_000, [compacted]), null);
  });
  void it('requires a drop strictly greater than 25 percentage points', () => {
    const first = request('m1', 0, { prompt: 10_000, cached: 2_800 });
    assert.equal(parse([first, request('m2', 100, { prompt: 10_000, cached: 299 })]).cacheDropPp, 25);
    assert.equal(parse([first, request('m2', 100, { prompt: 10_000, cached: 300 })]).cacheDropPp, null);
  });

  void it('breaks the comparison when an intervening request has no prompt count', () => {
    const first = request('m1', 0);
    const last = request('m3', 200, { cached: 0 });
    const missing = JSON.stringify({ type: 'message', providerData: { messageId: 'm2', rawUsage: {} } });
    assert.equal(parse([first, last]).cacheDropPp, 90);
    assert.equal(parse([first, last, missing]).cacheDropPp, null);
    assert.equal(parse([first, missing, last]).cacheDropPp, null);
  });
});
