import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { defaultConfig, LINE_IDS, MAX_LINES, PRESET_IDS } from '../../domain/config.ts';
import type { ColorDepth, StdinData, TranscriptActivity } from '../../domain/types.ts';
import { stripAnsi, visibleLen } from '../ansi.ts';
import { lineBudget, resolveCacheHitPct } from '../context.ts';
import { formatErrorLine, formatHud } from '../format-hud.ts';
import { previewFixture } from '../preview-fixture.ts';

const NOW = Date.parse('2026-12-03T10:00:00.000Z');

function render(
  preset: (typeof PRESET_IDS)[number],
  termWidth: number,
  colorDepth: ColorDepth = 'truecolor',
): string[] {
  const fixture = previewFixture(NOW);
  return formatHud({ ...fixture, config: defaultConfig(preset), termWidth, nowMs: NOW }, { colorDepth });
}

function renderContextOnly(
  contextWindow: NonNullable<StdinData['context_window']>,
  options: { preset?: (typeof PRESET_IDS)[number]; activity?: TranscriptActivity | null; termWidth?: number } = {},
  colorDepth: ColorDepth = 'none',
): string[] {
  return formatHud(
    {
      data: { model: { id: 'glm-5.4', display_name: 'GLM-5.4' }, context_window: contextWindow },
      config: defaultConfig(options.preset ?? 'full'),
      activity: options.activity ?? null,
      git: null,
      effort: null,
      termWidth: options.termWidth ?? 120,
      nowMs: NOW,
    },
    { colorDepth },
  );
}

void describe('formatHud', () => {
  void it('never exceeds the line budget for any preset or width', () => {
    for (const preset of PRESET_IDS) {
      for (let width = 40; width <= 220; width += 7) {
        for (const line of render(preset, width)) {
          assert.ok(
            visibleLen(line) <= lineBudget(width),
            `${preset}@${width}: ${visibleLen(line)} cols > ${lineBudget(width)}: ${stripAnsi(line)}`,
          );
        }
      }
    }
  });

  for (const id of LINE_IDS) {
    void it(`keeps the ${id} line inside the actual terminal, even on very narrow panes`, () => {
      const fixture = previewFixture(NOW);
      const activity = {
        ...fixture.activity,
        running: ['Read', 'Edit', 'Bash', 'Write'].map((name) => ({
          id: name,
          name,
          startMs: NOW,
          target: '中文路径'.repeat(6),
        })),
        todos: [{ content: 'Done', status: 'completed' as const }],
      };
      const config = { ...defaultConfig(), lines: [id] };
      for (const termWidth of [180, 60, 40, 25, 21, 20, 16, 7, 2, 1]) {
        const lines = formatHud({ ...fixture, activity, config, termWidth, nowMs: NOW });
        assert.equal(lines.length, termWidth === 1 ? 0 : 1);
        for (const line of lines) {
          assert.ok(visibleLen(line) < termWidth, `${id}@${termWidth}: ${stripAnsi(line)}`);
          if (id === 'tools' && termWidth >= 40) assert.match(stripAnsi(line), /\(\+2 running\)$/);
        }
      }
    });
  }

  for (const [errors, summary, detail] of [
    [0, '✓ Tools (2): Bash ×2', '✓ Bash ×2'],
    [1, '✗ Tools (2, 1 failed): Bash ×2', '✗ Bash ×2 (1 failed)'],
    [2, '✗ Tools (2): Bash ×2', '✗ Bash ×2'],
  ] as const) {
    void it(`reports a failure count of ${errors} for two calls in the summary and tools line`, () => {
      const fixture = previewFixture(NOW);
      const config = { ...defaultConfig(), lines: ['activity', 'tools'] as const };
      const activity = {
        ...fixture.activity,
        completed: [{ name: 'Bash', count: 2, errors, lastMs: NOW }],
        running: [],
        mcps: [],
        agents: [],
        skills: [],
        todos: [],
      };
      const input = { ...fixture, activity, config, termWidth: 120, nowMs: NOW };
      assert.deepEqual(formatHud(input, { colorDepth: 'none' }), [summary, detail]);
    });
  }

  void it('gives a running tool priority over completed failures', () => {
    const fixture = previewFixture(NOW);
    const config = { ...defaultConfig(), lines: ['activity', 'tools'] as const };
    const activity = {
      ...fixture.activity,
      completed: [{ name: 'Read', count: 1, errors: 1, lastMs: NOW }],
    };
    const input = { ...fixture, activity, config, termWidth: 120, nowMs: NOW };
    const [summary, detail] = formatHud(input, { colorDepth: 'none' });
    assert.match(summary ?? '', /^◐ Tools \(2\): Bash/);
    assert.equal(detail, '◐ Bash: pnpm verify | ✗ Read ×1');
  });

  void it('survives the host trimming every row: at most three rows, none blank or indented', () => {
    for (const preset of PRESET_IDS) {
      for (const width of [40, 80, 120, 200]) {
        const lines = render(preset, width, 'none');
        assert.ok(lines.length <= MAX_LINES, `${preset}@${width}: ${lines.length} rows`);
        for (const line of lines) assert.equal(line, line.trim(), `${preset}@${width}: ${JSON.stringify(line)}`);
      }
    }
  });

  void it('renders the full layout with every module at a wide width', () => {
    const lines = render('full', 220, 'none');
    assert.equal(lines.length, 3);
    assert.match(lines[0] ?? '', /^\[GLM-5\.4 ✦ xhigh\] │ codebuddy-hud git:\(main ↑1\) 6f \+503 -149 │ ◷ 47m/);
    assert.match(lines[0] ?? '', /│ Agents 1\/2 │ Team hud-port 2\/3 │ \[cmp:1\] │ Credits 12\.4 │/);
    assert.match(lines[0] ?? '', /118\.4 token\/s · TTFT 1\.6s · Cache 94%$/);
    assert.equal(lines[1], 'Context ███░░░░░░░ 34% (68k/200k) │ Quota: 76% left (3h15m)');
    assert.equal(
      lines[2],
      '◐ Tools (33): Bash, Read ×14, Edit ×6 +4 │ ◐ MCPs (2): context7, github │ ◐ Agents (1/2): Explore, general-purpose │ ▸ Todos 2/4 │ ✓ Skills (2): tdd ×2, codebase-design',
    );
  });

  void it('names what ran in the summary row, dropping the tool histogram before skill names', () => {
    assert.equal(
      render('full', 120, 'none')[2],
      '◐ Tools (33): Bash │ ◐ MCPs (2) │ ◐ Agents (1/2) │ ▸ Todos 2/4 │ ✓ Skills (2): tdd ×2, codebase-design',
    );
    assert.equal(
      render('full', 80, 'none')[2],
      '◐ Tools (33): Bash │ ◐ MCPs (2) │ ◐ Agents (1/2) │ ▸ Todos 2/4 │ ✓ Skills (2)',
    );
  });

  void it('renders a single-module activity row flush left', () => {
    const fixture = previewFixture(NOW);
    const config = { ...defaultConfig('full'), lines: ['identity', 'todos'] as const };
    const lines = formatHud({ ...fixture, config, termWidth: 120, nowMs: NOW }, { colorDepth: 'none' });
    assert.equal(lines[1], '▸ Wire statusLine with backup (2/4)');
  });

  void it('hides credits, quota and the effort glyph when the session reports none', () => {
    const fixture = previewFixture(NOW);
    const activity = { ...fixture.activity, credits: null, modelQuota: null };
    const [identity, usage] = formatHud(
      { ...fixture, activity, effort: null, config: defaultConfig('full'), termWidth: 220, nowMs: NOW },
      { colorDepth: 'none' },
    );
    assert.match(identity ?? '', /^\[GLM-5\.4\] │/);
    assert.doesNotMatch(identity ?? '', /Credits/);
    assert.equal(usage, 'Context ███░░░░░░░ 34% (68k/200k)');
  });

  void it('marks an anomalous prompt-cache drop on the capsule and as a badge', () => {
    const fixture = previewFixture(NOW);
    const activity = fixture.activity === null ? null : { ...fixture.activity, cacheDropPp: 62 };
    const [identity] = formatHud(
      { ...fixture, activity, config: defaultConfig('full'), termWidth: 220, nowMs: NOW },
      { colorDepth: 'none' },
    );
    assert.match(identity ?? '', /\[! Cache -62pp\]/);
    assert.match(identity ?? '', /Cache 94%!$/);
  });

  void it('degrades git and context detail on narrow panes instead of wrapping', () => {
    const [identity] = render('full', 80, 'none');
    const [, usage] = render('full', 44, 'none');
    assert.match(identity ?? '', /git:\(main\) 6f/);
    assert.doesNotMatch(identity ?? '', /\+503/);
    assert.equal(usage, 'Context ███░░░░░░░ 34% │ Quota: 76% left');
  });

  void it('surfaces merge conflicts in both wide and narrow git views and stays quiet when clean', () => {
    const fixture = previewFixture(NOW);
    const conflictedGit = { ...fixture.git, conflicted: 2 };
    const [wideConflict] = formatHud(
      { ...fixture, git: conflictedGit, config: defaultConfig('full'), termWidth: 200, nowMs: NOW },
      { colorDepth: 'none' },
    );
    const [narrowConflict] = formatHud(
      { ...fixture, git: conflictedGit, config: defaultConfig('full'), termWidth: 80, nowMs: NOW },
      { colorDepth: 'none' },
    );
    assert.match(wideConflict ?? '', /codebuddy-hud git:\(main =2 ↑1\) 6f \+503 -149/);
    assert.match(narrowConflict ?? '', /codebuddy-hud git:\(main =2\) 6f/);

    const cleanGit = {
      ...fixture.git,
      dirty: false,
      changedFiles: 0,
      staged: 0,
      modified: 0,
      untracked: 0,
      stash: 0,
      ahead: 0,
      diffAdded: 0,
      diffDeleted: 0,
    };
    const [cleanLine] = formatHud(
      { ...fixture, git: cleanGit, config: defaultConfig('full'), termWidth: 200, nowMs: NOW },
      { colorDepth: 'none' },
    );
    assert.match(cleanLine ?? '', /codebuddy-hud git:\(main\) │/);
  });

  void it('folds context and the model quota into the single zen row', () => {
    const lines = render('zen', 160, 'none');
    assert.equal(lines.length, 1);
    assert.match(lines[0] ?? '', /Ctx 34% │ Quota 76%$/);
  });

  void it('emits no escape sequences when color is off', () => {
    for (const line of render('full', 120, 'none')) assert.doesNotMatch(line, new RegExp(String.fromCharCode(0x1b)));
  });

  void it('draws the model in CodeBuddy brand green as truecolor, or its nearest xterm-256 color', () => {
    const brandTruecolor = '\u001b[38;2;40;184;148m';
    const [truecolor = ''] = render('full', 120, 'truecolor');
    assert.ok(truecolor.startsWith(`${brandTruecolor}[${brandTruecolor}`), JSON.stringify(truecolor.slice(0, 40)));

    const [ansi256 = ''] = render('full', 120, 'ansi256');
    assert.ok(ansi256.startsWith('\u001b[38;5;36m['), JSON.stringify(ansi256.slice(0, 40)));
    assert.doesNotMatch(ansi256, /\[38;2;/);
    assert.equal(stripAnsi(ansi256), stripAnsi(truecolor));
  });

  void it('fills the context bar green while healthy, amber from half full, red from 80%', () => {
    const fills = [34, 50, 80].map((pct) => {
      const usage = renderContextOnly({ context_window_size: 100_000, used_percentage: pct }, {}, 'truecolor')[1];
      return /Context\S* (\S+?)█/.exec(usage ?? '')?.[1];
    });
    assert.deepEqual(fills, ['\u001b[38;2;40;184;148m', '\u001b[38;2;232;168;58m', '\u001b[38;2;248;81;73m']);
  });

  void it('stays quiet without a transcript or git and shows an empty context bar before the first turn', () => {
    const lines = formatHud(
      {
        data: { model: { display_name: 'Hy4 flash' }, context_window: { context_window_size: 200_000 } },
        config: defaultConfig('full'),
        activity: null,
        git: null,
        effort: null,
        termWidth: 120,
        nowMs: NOW,
      },
      { colorDepth: 'none' },
    );
    assert.deepEqual(lines, ['[Hy4 flash]', 'Context ░░░░░░░░░░ 0% (0/200k)']);
  });

  void it('labels the context bar as compact when used_percentage exceeds the full-window ratio', () => {
    const lines = renderContextOnly({
      context_window_size: 1_000_000,
      current_usage: { input_tokens: 2, cache_creation_input_tokens: 447, cache_read_input_tokens: 214_239 },
      used_percentage: 54,
    });
    assert.equal(lines[1], 'Context █████░░░░░ 54% compact (215k/1M)');
  });

  void it('omits the compact label when used_percentage matches the full-window ratio', () => {
    const lines = renderContextOnly({
      context_window_size: 1_000_000,
      current_usage: { input_tokens: 360_620 },
      used_percentage: 36,
    });
    assert.equal(lines[1], 'Context ████░░░░░░ 36% (361k/1M)');
  });

  void it('omits the compact label at or within the exact 1pp tolerance and labels strictly above 1pp', () => {
    const belowOnePp = renderContextOnly({
      context_window_size: 1_000_000,
      current_usage: { input_tokens: 10_100 },
      used_percentage: 2,
    });
    assert.equal(belowOnePp[1], 'Context █░░░░░░░░░ 2% (10k/1M)');

    // IEEE 754 edge: (29 / 100) * 100 === 28.999999999999996, yet exact gap is 1pp, not > 1pp.
    const exactOnePp = renderContextOnly({
      context_window_size: 100,
      current_usage: { input_tokens: 29 },
      used_percentage: 30,
    });
    assert.equal(exactOnePp[1], 'Context ███░░░░░░░ 30% (29/100)');

    const aboveOnePp = renderContextOnly({
      context_window_size: 100,
      current_usage: { input_tokens: 29 },
      used_percentage: 30.1,
    });
    assert.equal(aboveOnePp[1], 'Context ███░░░░░░░ 30% compact (29/100)');
  });

  void it('does not label context as compact when current_usage is absent from stdin', () => {
    const fixture = previewFixture(NOW);
    const lines = renderContextOnly(
      { context_window_size: 200_000, current_usage: null, used_percentage: 40 },
      { activity: { ...fixture.activity, modelQuota: null, contextTokens: 20_000 } },
    );
    assert.equal(lines[1], 'Context ████░░░░░░ 40% (20k/200k)');
  });

  void it('keeps zen context percentage aligned with host used_percentage under a compact window', () => {
    const lines = renderContextOnly(
      {
        context_window_size: 1_000_000,
        current_usage: { input_tokens: 2, cache_creation_input_tokens: 447, cache_read_input_tokens: 214_239 },
        used_percentage: 54,
      },
      { preset: 'zen' },
    );
    assert.equal(lines.length, 1);
    assert.match(lines[0] ?? '', /Ctx 54%$/);
  });

  void it('drops the compact label together with capacity on narrow panes', () => {
    const fixture = previewFixture(NOW);
    const [, usage] = formatHud(
      {
        ...fixture,
        data: {
          ...fixture.data,
          context_window: {
            context_window_size: 1_000_000,
            current_usage: { input_tokens: 2, cache_creation_input_tokens: 447, cache_read_input_tokens: 214_239 },
            used_percentage: 54,
          },
        },
        config: defaultConfig('full'),
        termWidth: 50,
        nowMs: NOW,
      },
      { colorDepth: 'none' },
    );
    assert.ok(usage !== undefined);
    assert.ok(visibleLen(usage) <= lineBudget(50), `${visibleLen(usage)} > ${lineBudget(50)}: ${usage}`);
    assert.match(usage, /^Context █████░░░░░ 54% │/);
    assert.doesNotMatch(usage, /compact|\(215k\/1M\)/);
  });

  void it('degrades malformed negative current_usage without labeling compact in formatHud', () => {
    // Positive control: valid lower usage triggers compact when host used_percentage exceeds window ratio.
    const validLines = renderContextOnly({
      context_window_size: 1_000_000,
      current_usage: { input_tokens: 100_000 },
      used_percentage: 50,
    });
    assert.equal(validLines[1], 'Context █████░░░░░ 50% compact (100k/1M)');

    const malformedLines = renderContextOnly({
      context_window_size: 1_000_000,
      current_usage: { input_tokens: 500_000, cache_read_input_tokens: -400_000 },
      used_percentage: 50,
    });
    assert.equal(malformedLines[1], 'Context █████░░░░░ 50% (500k/1M)');
  });

  void it('degrades negative current_usage in resolveCacheHitPct while computing valid hit rates', () => {
    // Positive control: valid non-negative tokens compute exact cache hit percentage.
    assert.equal(
      resolveCacheHitPct(
        {
          context_window: {
            context_window_size: 1_000_000,
            current_usage: { input_tokens: 100, cache_read_input_tokens: 100 },
          },
        },
        null,
      ),
      50,
    );
    assert.equal(
      resolveCacheHitPct(
        {
          context_window: {
            context_window_size: 1_000_000,
            current_usage: { input_tokens: 100, cache_read_input_tokens: -50 },
          },
        },
        null,
      ),
      null,
    );
  });

  void it('only infers compact when host used_percentage is within 0..100 before clamping', () => {
    // Positive control: in-range 100% against a smaller auto-compact window still labels compact.
    const inRange = renderContextOnly({
      context_window_size: 1_000_000,
      current_usage: { input_tokens: 200_000 },
      used_percentage: 100,
    });
    assert.equal(inRange[1], 'Context ██████████ 100% compact (200k/1M)');

    const overMax = renderContextOnly({
      context_window_size: 1_000_000,
      current_usage: { input_tokens: 500_000 },
      used_percentage: 150,
    });
    assert.equal(overMax[1], 'Context ██████████ 100% (500k/1M)');

    const belowZero = renderContextOnly({
      context_window_size: 1_000_000,
      current_usage: { input_tokens: 500_000 },
      used_percentage: -5,
    });
    assert.equal(belowZero[1], 'Context ░░░░░░░░░░ 0% (500k/1M)');
  });

  void it('falls back cleanly when finite current_usage token fields overflow to Infinity on addition', () => {
    const fixture = previewFixture(NOW);
    const overflowWindow = {
      context_window_size: 1_000_000,
      current_usage: { input_tokens: 1e308, cache_read_input_tokens: 1e308 },
      used_percentage: 50,
    };
    const lines = renderContextOnly(overflowWindow, {
      activity: { ...fixture.activity, modelQuota: null, contextTokens: 120_000, cacheHitPct: 75 },
    });
    assert.equal(lines[1], 'Context █████░░░░░ 50% (120k/1M)');
    assert.equal(
      resolveCacheHitPct(
        { context_window: overflowWindow },
        { ...fixture.activity, contextTokens: 120_000, cacheHitPct: 75 },
      ),
      75,
    );
  });
});

void describe('formatErrorLine', () => {
  void it('prints the error as one plain row', () => {
    assert.equal(formatErrorLine(new Error('cache unreadable')), 'codebuddy-hud: cache unreadable');
  });

  void it('strips terminal escapes and line breaks an error message may quote', () => {
    const line = formatErrorLine(new Error('bad \u001b]0;pwned\u0007\u001b[2Jpath\nnext'));
    assert.equal(line, 'codebuddy-hud: bad path next');
  });
});
