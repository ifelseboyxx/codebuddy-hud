import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { parseStdin } from '../stdin.ts';

// Captured from CodeBuddy Code 2.191.3 (paths sanitized).
const HOST_SAMPLE = {
  hook_event_name: 'Status',
  session_id: '01a284bb-7038-7599-bbdb-fc74a65d536f',
  session_name: 'Respond with single word hi',
  transcript_path: '/home/dev/.codebuddy/projects/home-dev-demo/01a284bb-7038-7599-bbdb-fc74a65d536f.jsonl',
  cwd: '/home/dev/demo',
  permission_mode: 'default',
  model: { id: 'hy4flash-free', display_name: 'Hy4 flash' },
  workspace: { current_dir: '/home/dev/demo', project_dir: '/home/dev/demo', added_dirs: [] },
  version: '2.191.3',
  output_style: { name: 'default' },
  cost: {
    total_cost_usd: 0,
    total_duration_ms: 22_345,
    total_api_duration_ms: 4_299,
    total_lines_added: 0,
    total_lines_removed: 0,
  },
  context_window: {
    total_input_tokens: 25_486,
    total_output_tokens: 27,
    context_window_size: 960_000,
    current_usage: {
      input_tokens: 25_486,
      output_tokens: 27,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
    used_percentage: 2.65,
    remaining_percentage: 97.35,
  },
  exceeds_200k_tokens: false,
};

void describe('parseStdin', () => {
  void it('reads the host sample', () => {
    const data = parseStdin(JSON.stringify(HOST_SAMPLE));
    assert.equal(data.model?.display_name, 'Hy4 flash');
    assert.equal(data.session_name, 'Respond with single word hi');
    assert.equal(data.permission_mode, 'default');
    assert.equal(data.context_window?.remaining_percentage, 97.35);
    assert.equal(data.cost?.total_duration_ms, 22_345);
    assert.equal(data.team, null);
  });

  void it('reads a complete team and drops a partial one', () => {
    const team = { name: 'hud-port', active_members: 2, total_members: 3 };
    assert.deepEqual(parseStdin(JSON.stringify({ ...HOST_SAMPLE, team })).team, team);
    assert.equal(parseStdin(JSON.stringify({ ...HOST_SAMPLE, team: { ...team, total_members: -1 } })).team, null);
    assert.equal(parseStdin(JSON.stringify({ ...HOST_SAMPLE, team: { name: '', active_members: 1 } })).team, null);
  });

  void it('drops negative current_usage token fields while preserving valid counts', () => {
    const validParsed = parseStdin(
      JSON.stringify({
        context_window: {
          context_window_size: 1_000_000,
          current_usage: { input_tokens: 200_000, cache_read_input_tokens: 100_000 },
          used_percentage: 60,
        },
      }),
    );
    assert.deepEqual(validParsed.context_window?.current_usage, {
      input_tokens: 200_000,
      output_tokens: undefined,
      cache_creation_input_tokens: undefined,
      cache_read_input_tokens: 100_000,
    });

    const malformedParsed = parseStdin(
      JSON.stringify({
        context_window: {
          context_window_size: 1_000_000,
          current_usage: { input_tokens: 500_000, cache_read_input_tokens: -400_000 },
          used_percentage: 50,
        },
      }),
    );
    assert.equal(malformedParsed.context_window?.current_usage, null);
  });

  void it('drops current_usage when finite token fields overflow to Infinity when summed', () => {
    assert.deepEqual(
      parseStdin(JSON.stringify(HOST_SAMPLE)).context_window?.current_usage,
      HOST_SAMPLE.context_window.current_usage,
    );
    const overflowParsed = parseStdin(
      JSON.stringify({
        context_window: {
          context_window_size: 1_000_000,
          current_usage: { input_tokens: 1e308, cache_read_input_tokens: 1e308 },
          used_percentage: 50,
        },
      }),
    );
    assert.equal(overflowParsed.context_window?.current_usage, null);
  });
});
