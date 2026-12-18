import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import type { TranscriptActivity } from '../../domain/types.ts';
import { emptyParserState } from '../parser-state.ts';
import { toActivity, TranscriptParser } from '../transcript-parser.ts';

// Real CodeBuddy Code 2.191.3 sessions (paths and ids sanitized): the same prompt in `--tool-mode cli`
// (hy4flash-free, then `/compact`, `/greet` and one MCP call) and `--tool-mode ptc` (deepseek-v4.1-flash via REPL).
const FIXTURES = path.join(import.meta.dirname, 'fixtures');
const NOW = 1_797_600_000_000;

type Entry = Record<string, unknown>;

function fixtureLines(name: string): string[] {
  return fs.readFileSync(path.join(FIXTURES, name), 'utf8').split('\n');
}

function fold(lines: readonly string[]): TranscriptActivity {
  const parser = new TranscriptParser(emptyParserState(), NOW);
  for (const line of lines) parser.line(line);
  return toActivity(parser.state);
}

/** Folds up to and including the first entry that matches. */
function foldUntil(lines: readonly string[], match: (entry: Entry) => boolean): TranscriptActivity {
  const end = lines.findIndex((line) => line.length > 0 && match(JSON.parse(line) as Entry));
  assert.ok(end >= 0, 'fixture has the matching entry');
  return fold(lines.slice(0, end + 1));
}

function counts(entries: TranscriptActivity['completed']): string[] {
  return entries.map((e) => `${e.name} ${e.count}/${e.errors}`).sort();
}

const CLI = fixtureLines('cli-session.jsonl');
const PTC = fixtureLines('ptc-session.jsonl');

function isFirstBashCall(entry: Entry): boolean {
  if (entry.type === 'function_call') return entry.name === 'Bash';
  const data = entry.data as Entry | undefined;
  return entry.type === 'ptc-execution' && entry.event === 'tool/call' && data?.name === 'Bash';
}

void describe('TranscriptParser on cli transcripts', () => {
  void it('counts finished tools and the Bash call that exited non-zero as an error', () => {
    assert.deepEqual(counts(fold(CLI).completed), ['Bash 2/1', 'Read 1/0', 'ToolSearch 1/0']);
  });

  void it('shows an unfinished tool as running with its target', () => {
    const activity = foldUntil(CLI, isFirstBashCall);
    assert.deepEqual(
      activity.running.map((t) => [t.name, t.target]),
      [['Bash', 'ls']],
    );
  });

  void it('tracks the task list from TaskCreate and TaskUpdate results', () => {
    assert.deepEqual(foldUntil(CLI, isFirstBashCall).todos, [
      { content: 'Read notes', status: 'completed' },
      { content: 'List files', status: 'in_progress' },
    ]);
  });

  void it('clears the task list when the host reports every task done', () => {
    assert.deepEqual(fold(CLI).todos, []);
  });

  void it('counts Skill tool calls as skills, not tools', () => {
    const activity = fold(CLI);
    assert.deepEqual(counts(activity.skills), ['greet 2/0']);
    assert.equal(
      activity.completed.some((t) => t.name === 'Skill'),
      false,
    );
  });

  void it('records the Agent call as a finished sub-agent of the host-reported role', () => {
    assert.deepEqual(
      fold(CLI).agents.map((a) => [a.type, a.description, a.status]),
      [['general-purpose', 'Count lines in notes.txt', 'completed']],
    );
  });

  void it('unwraps a deferred MCP call into its server', () => {
    assert.deepEqual(
      fold(CLI).mcps.map((m) => [m.name, m.calls, m.lastError]),
      [['plugin_terminal_hud_codebuddy_hud', 1, false]],
    );
  });

  void it('counts the /compact summary as one compaction', () => {
    assert.equal(fold(CLI).compactions, 1);
  });

  void it('keeps the latest model quota the host reported', () => {
    assert.deepEqual(fold(CLI).modelQuota, { model: 'hy4flash-free', usedPct: 3, resetsAtSec: 1_797_608_615 });
  });

  void it('reports zero credits for a free model', () => {
    assert.equal(fold(CLI).credits, 0);
  });

  void it('takes TTFT and decode speed from the last request the host timed', () => {
    const activity = fold(CLI);
    assert.equal(activity.ttftMs, 1553);
    assert.ok((activity.decodeTokensPerSec ?? 0) > 0);
  });
});

void describe('TranscriptParser on ptc transcripts', () => {
  void it('counts the tools run inside REPL and hides the REPL container', () => {
    assert.deepEqual(counts(fold(PTC).completed), ['Bash 2/1', 'Read 1/0']);
  });

  void it('shows a REPL-run tool as running until its result', () => {
    assert.deepEqual(
      foldUntil(PTC, isFirstBashCall).running.map((t) => [t.name, t.target]),
      [['Bash', 'ls']],
    );
  });

  void it('tracks the task list from REPL task results', () => {
    assert.deepEqual(foldUntil(PTC, isFirstBashCall).todos, [
      { content: 'Read notes', status: 'completed' },
      { content: 'List files', status: 'in_progress' },
    ]);
  });

  void it('records skills and the sub-agent launched from REPL', () => {
    const activity = fold(PTC);
    assert.deepEqual(counts(activity.skills), ['greet 1/0']);
    assert.deepEqual(
      activity.agents.map((a) => [a.type, a.status]),
      [['general-purpose', 'completed']],
    );
  });

  void it('sums main-thread request credits and sub-agent stage credits', () => {
    // 0.45 + 0.04 + 0.05 + 0.04 + 0.05 + 0.04 from the main requests, 0.24 + 0.02 from the sub-agent.
    assert.equal(Number(fold(PTC).credits?.toFixed(2)), 0.93);
  });

  void it('reports no model quota when the host sent none', () => {
    assert.equal(fold(PTC).modelQuota, null);
  });

  void it('ends a REPL-run tool by call id when its result omits the tool name', () => {
    const ptc = (event: string, data: Entry): string =>
      JSON.stringify({ type: 'ptc-execution', timestamp: NOW, event, data });
    const started = ptc('tool/call', { callId: 'p1', name: 'Read', input: { value: { file_path: '/a/b.ts' } } });
    assert.deepEqual(
      fold([started]).running.map((t) => t.name),
      ['Read'],
    );
    const ended = fold([started, ptc('tool/result', { callId: 'p1', status: 'succeeded', output: { value: {} } })]);
    assert.equal(ended.running.length, 0);
    assert.deepEqual(counts(ended.completed), ['Read 1/0']);
  });
});

void describe('TranscriptParser edge cases', () => {
  const call = (callId: string, name: string, args: Entry): string =>
    JSON.stringify({ type: 'function_call', timestamp: NOW - 5000, callId, name, arguments: JSON.stringify(args) });
  const prompt = (providerData: Entry = {}): string =>
    JSON.stringify({ type: 'message', role: 'user', timestamp: NOW, content: [], providerData });

  const todos = [{ content: 'Keep me', status: 'pending' }];
  const seed = call('seed', 'TodoWrite', { todos });
  const deferredUpdate = call('u', 'DeferExecuteTool', { toolName: 'TaskUpdate', params: {} });
  const clear = JSON.stringify({
    type: 'function_call_result',
    callId: 'u',
    status: 'completed',
    providerData: { toolResult: { rawResponse: { todos: [] } } },
  });

  for (const [reason, calls] of [
    ['unknown', []],
    ['unrelated', [call('u', 'Read', {})]],
    ['abandoned', [deferredUpdate, prompt()]],
    ['evicted', [deferredUpdate, ...Array.from({ length: 64 }, (_, i) => call(`read-${i}`, 'Read', {}))]],
    ['already completed', [deferredUpdate, clear, call('again', 'TodoWrite', { todos })]],
  ] as const) {
    void it(`ignores a todo list returned by an ${reason} call`, () => {
      assert.deepEqual(fold([seed]).todos, todos);
      assert.deepEqual(fold([seed, deferredUpdate, clear]).todos, []);
      assert.deepEqual(fold([seed, ...calls, clear]).todos, todos);
    });
  }

  void it('abandons running tools when a new prompt arrives', () => {
    assert.equal(fold([call('c1', 'Bash', { command: 'sleep 9' })]).running.length, 1);
    assert.equal(fold([call('c1', 'Bash', { command: 'sleep 9' }), prompt()]).running.length, 0);
  });

  void it('counts a typed slash skill once even though the model then loads it with the Skill tool', () => {
    const typed = prompt({ selectedSkillCalls: [{ skill: 'greet' }] });
    assert.deepEqual(counts(fold([typed]).skills), ['greet 1/0']);
    assert.deepEqual(counts(fold([typed, call('c1', 'Skill', { skill: 'greet' })]).skills), ['greet 1/0']);
    assert.deepEqual(
      counts(fold([typed, call('c1', 'Skill', { skill: 'greet' }), call('c2', 'Skill', { skill: 'greet' })]).skills),
      ['greet 2/0'],
    );
  });

  void it('strips terminal escapes from model-written tool targets', () => {
    assert.equal(fold([call('c1', 'Bash', { command: 'ls' })]).running[0]?.target, 'ls');
    const target = fold([call('c1', 'Bash', { command: 'ls \u001b]0;pwned\u0007\u001b[31mred' })]).running[0]?.target;
    assert.equal(target?.includes('\u001b'), false);
  });

  void it('ignores lines that are not JSON objects', () => {
    assert.equal(fold([call('c1', 'Read', {})]).running.length, 1);
    assert.deepEqual(fold(['not json', '[]', '{"type":1}']).running, []);
  });
  void it('tracks prototype-named call and task IDs after a reset', () => {
    const task = { id: '__proto__', subject: 'test', status: 'pending' };
    const update = JSON.stringify({
      type: 'function_call_result',
      callId: 'update',
      status: 'completed',
      providerData: { toolResult: { rawResponse: { task: { ...task, status: 'completed' } } } },
    });
    const activity = fold([
      prompt(),
      call('__proto__', 'Read', {}),
      call('create', 'TodoWrite', { todos: [task] }),
      call('update', 'TaskUpdate', {}),
      update,
    ]);
    assert.equal(activity.running[0]?.name, 'Read');
    assert.deepEqual(activity.todos, [{ content: 'test', status: 'completed' }]);
  });
});
