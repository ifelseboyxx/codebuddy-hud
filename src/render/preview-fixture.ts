import type { GitStatusInfo, StdinData, TranscriptActivity } from '../domain/types.ts';

const MIN = 60_000;

/** Deterministic sample session used by `preview` and render tests. */
export function previewFixture(nowMs: number): {
  readonly data: StdinData;
  readonly activity: TranscriptActivity;
  readonly git: GitStatusInfo;
  readonly effort: string;
} {
  const nowSec = nowMs / 1000;
  return {
    data: {
      session_id: 'preview',
      session_name: 'Port the HUD',
      cwd: '/Users/me/work/codebuddy-hud',
      workspace: { current_dir: '/Users/me/work/codebuddy-hud', project_dir: '/Users/me/work/codebuddy-hud' },
      model: { id: 'glm-5.4', display_name: 'GLM-5.4' },
      permission_mode: 'default',
      context_window: {
        context_window_size: 200_000,
        current_usage: { input_tokens: 3_906, cache_creation_input_tokens: 0, cache_read_input_tokens: 64_100 },
        used_percentage: 34,
        remaining_percentage: 66,
      },
      cost: {
        total_duration_ms: 47 * MIN,
        total_api_duration_ms: 920_000,
        total_lines_added: 503,
        total_lines_removed: 149,
      },
      team: { name: 'hud-port', active_members: 2, total_members: 3 },
    },
    activity: {
      running: [{ id: 't9', name: 'Bash', target: 'pnpm verify', startMs: nowMs - 12_000 }],
      completed: [
        { name: 'Read', count: 14, errors: 0, lastMs: nowMs - MIN },
        { name: 'Edit', count: 6, errors: 0, lastMs: nowMs - 2 * MIN },
        { name: 'Grep', count: 5, errors: 0, lastMs: nowMs - 3 * MIN },
        { name: 'Bash', count: 4, errors: 1, lastMs: nowMs - 4 * MIN },
        { name: 'Write', count: 2, errors: 0, lastMs: nowMs - 5 * MIN },
        { name: 'WebFetch', count: 1, errors: 0, lastMs: nowMs - 9 * MIN },
      ],
      skills: [
        { name: 'tdd', count: 2, errors: 0, lastMs: nowMs - 6 * MIN },
        { name: 'codebase-design', count: 1, errors: 0, lastMs: nowMs - 20 * MIN },
      ],
      mcps: [
        { name: 'context7', calls: 3, running: 1, lastError: false, lastMs: nowMs },
        { name: 'github', calls: 2, running: 0, lastError: false, lastMs: nowMs - 8 * MIN },
      ],
      agents: [
        {
          id: 'a1',
          type: 'Explore',
          description: 'Map transcript host contract',
          model: '',
          status: 'running',
          background: false,
          startMs: nowMs - 2 * MIN,
          endMs: null,
        },
        {
          id: 'a2',
          type: 'general-purpose',
          description: 'Audit settings writer',
          model: '',
          status: 'completed',
          background: false,
          startMs: nowMs - 15 * MIN,
          endMs: nowMs - 9 * MIN,
        },
      ],
      todos: [
        { content: 'Scaffold collectors', status: 'completed' },
        { content: 'Render identity and usage rows', status: 'completed' },
        { content: 'Wire statusLine with backup', status: 'in_progress' },
        { content: 'Write README', status: 'pending' },
      ],
      contextTokens: 68_006,
      cacheHitPct: 94.3,
      cacheDropPp: null,
      ttftMs: 1_600,
      compactions: 1,
      decodeTokensPerSec: 118.4,
      credits: 12.4,
      modelQuota: { model: 'glm-5.4', usedPct: 24, resetsAtSec: Math.floor(nowSec + 3 * 3600 + 15 * 60) },
    },
    git: {
      branch: 'main',
      dirty: true,
      changedFiles: 6,
      staged: 2,
      modified: 3,
      deleted: 0,
      renamed: 0,
      untracked: 1,
      conflicted: 0,
      stash: 1,
      ahead: 1,
      behind: 0,
      diffAdded: 503,
      diffDeleted: 149,
    },
    effort: 'xhigh',
  };
}
