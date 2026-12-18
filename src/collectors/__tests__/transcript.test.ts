import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { collectTranscript } from '../transcript.ts';

let root: string;
let cacheDir: string;
let file: string;

function use(id: string, name: string): string {
  return `${JSON.stringify({ type: 'function_call', callId: id, name, arguments: '{}' })}\n`;
}

function result(id: string): string {
  return `${JSON.stringify({ type: 'function_call_result', callId: id, status: 'completed' })}\n`;
}

function scan(transcriptPath: string = file): ReturnType<typeof collectTranscript> {
  return collectTranscript({ transcriptPath, trustedRoot: root, cacheDir, nowMs: Date.now() });
}

void describe('collectTranscript', () => {
  beforeEach(() => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'codebuddy-hud-transcript-'));
    root = path.join(base, 'codebuddy');
    cacheDir = path.join(base, 'cache');
    fs.mkdirSync(path.join(root, 'projects'), { recursive: true });
    file = path.join(root, 'projects', 's.jsonl');
  });

  afterEach(() => {
    fs.rmSync(path.dirname(root), { recursive: true, force: true });
  });

  void it('resumes from the cached offset and only consumes complete lines', () => {
    fs.writeFileSync(file, use('t1', 'Read'));
    assert.equal(scan()?.running.length, 1);

    // A half-written line must wait for its newline.
    const partial = result('t1');
    fs.appendFileSync(file, partial.slice(0, 20));
    assert.equal(scan()?.running.length, 1);
    fs.appendFileSync(file, partial.slice(20));
    const after = scan();
    assert.equal(after?.running.length, 0);
    assert.deepEqual(
      after?.completed.map((c) => [c.name, c.count]),
      [['Read', 1]],
    );

    fs.appendFileSync(file, use('t2', 'Read') + result('t2'));
    assert.deepEqual(
      scan()?.completed.map((c) => [c.name, c.count]),
      [['Read', 2]],
    );
  });

  void it('rescans from scratch when the transcript is replaced', () => {
    fs.writeFileSync(file, use('t1', 'Read') + result('t1') + use('t2', 'Edit') + result('t2'));
    assert.equal(scan()?.completed.length, 2);
    const replacement = `${file}.new`;
    fs.writeFileSync(replacement, use('t3', 'Grep') + result('t3'));
    fs.renameSync(replacement, file);
    assert.deepEqual(
      scan()?.completed.map((c) => c.name),
      ['Grep'],
    );
  });

  void it('discards a cache with a corrupt nested field and rescans the transcript', () => {
    fs.writeFileSync(file, use('t1', 'Read') + result('t1') + use('t2', 'Edit'));
    assert.equal(scan()?.completed.length, 1);
    const [cacheFile] = fs.readdirSync(cacheDir).filter((name) => name.startsWith('transcript-'));
    assert.ok(cacheFile !== undefined, 'the first scan writes a cache');
    const cachePath = path.join(cacheDir, cacheFile);
    const cache = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as { state: Record<string, unknown> };
    fs.writeFileSync(cachePath, JSON.stringify({ ...cache, state: { ...cache.state, agents: null } }));

    const after = scan();
    assert.deepEqual(
      after?.completed.map((c) => [c.name, c.count]),
      [['Read', 1]],
    );
    assert.deepEqual(
      after?.running.map((t) => t.name),
      ['Edit'],
    );
    assert.deepEqual(after?.agents, []);
  });

  for (const [reason, invalid] of [
    ['unsafe', 'Read\u001b[31m'],
    ['too long', 'x'.repeat(65)],
  ] as const) {
    void it(`rescans when a cached tool name is ${reason}`, () => {
      fs.writeFileSync(file, use('t1', 'Read') + result('t1'));
      assert.equal(scan()?.completed[0]?.name, 'Read');
      const [name] = fs.readdirSync(cacheDir);
      assert.ok(name);
      const cache = path.join(cacheDir, name);
      const saved = fs.readFileSync(cache, 'utf8');
      fs.writeFileSync(cache, saved.replace('"Read":', `${JSON.stringify(invalid)}:`));
      assert.equal(scan()?.completed[0]?.name, 'Read');
    });
  }

  void it('ignores transcripts outside the trusted CodeBuddy directory', () => {
    fs.writeFileSync(file, use('t1', 'Read'));
    assert.equal(scan()?.running[0]?.name, 'Read');
    const outside = path.join(path.dirname(root), 'outside.jsonl');
    fs.writeFileSync(outside, use('t1', 'Read'));
    assert.equal(scan(outside), null);
  });
  void it('ignores missing transcripts', () => {
    fs.writeFileSync(file, use('t1', 'Read'));
    assert.equal(scan()?.running[0]?.name, 'Read');
    assert.equal(scan(path.join(root, 'projects', 'missing.jsonl')), null);
  });
  void it('counts each main request once across scans while including each billed sub-agent stage', () => {
    const usage = (messageId: string, credit: number, prompt: number): string =>
      JSON.stringify({ type: 'message', providerData: { messageId, rawUsage: { credit, prompt_tokens: prompt } } }) +
      '\n';
    const first = usage('__proto__', 1, 100);
    fs.writeFileSync(file, first + usage('second', 2, 200));
    assert.equal(scan()?.credits, 3);
    const stage = JSON.stringify({ type: 'credit-usage', providerData: { messageId: '__proto__', credit: 4 } }) + '\n';
    fs.appendFileSync(file, first + stage + stage);
    const after = scan();
    assert.equal(after?.credits, 11);
    assert.equal(after?.contextTokens, 200);
  });

  void it('retains prototype-named calls and counts on cache reload', () => {
    fs.writeFileSync(file, use('__proto__', 'constructor'));
    assert.equal(scan()?.running[0]?.id, '__proto__');
    fs.appendFileSync(file, result('__proto__') + use('c2', 'toString') + result('c2'));
    assert.deepEqual(
      scan()
        ?.completed.map((c) => [c.name, c.count])
        .sort(),
      [
        ['constructor', 1],
        ['toString', 1],
      ],
    );
  });

  void it('matches a pending task across scans without listing it as a running tool', () => {
    fs.writeFileSync(file, use('create', 'TaskCreate'));
    assert.deepEqual(scan()?.running, []);
    const todos = [{ content: 'Read notes', status: 'pending' }];
    const completed = JSON.stringify({
      type: 'function_call_result',
      callId: 'create',
      status: 'completed',
      providerData: { toolResult: { rawResponse: { todos } } },
    });
    fs.appendFileSync(file, completed + '\n');
    assert.deepEqual(scan()?.todos, todos);
  });

  void it('rescans when a rewrite shrinks an incomplete tail but stays past the consumed offset', () => {
    fs.writeFileSync(file, use('t1', 'Read'));
    assert.equal(scan()?.running[0]?.name, 'Read');
    fs.appendFileSync(file, 'x'.repeat(256));
    assert.equal(scan()?.running[0]?.name, 'Read');
    fs.writeFileSync(file, use('t1', 'Edit') + result('t1'));
    assert.equal(scan()?.completed[0]?.name, 'Edit');
  });

  void it('rescans when the previous boundary changes during an in-place rewrite', () => {
    fs.writeFileSync(file, use('t1', 'Read'));
    assert.equal(scan()?.running[0]?.name, 'Read');
    fs.writeFileSync(file, use('t1', 'Edit') + result('t1'));
    assert.equal(scan()?.completed[0]?.name, 'Edit');
  });

  void it('recomputes credits when a growing transcript rewrites its first request', () => {
    const history = (credit: number) =>
      JSON.stringify({ type: 'message', providerData: { messageId: 'first', rawUsage: { credit } } }) +
      '\n' +
      JSON.stringify({ padding: 'x'.repeat(8192) }) +
      '\n';
    fs.writeFileSync(file, history(1));
    assert.equal(scan()?.credits, 1);
    fs.writeFileSync(file, history(9) + use('t2', 'Edit'));
    const updated = scan();
    assert.equal(updated?.credits, 9);
    assert.equal(updated?.running[0]?.name, 'Edit');
  });

  void it('rescans a same-length rewrite between unchanged scan boundaries', () => {
    const padding = JSON.stringify({ padding: 'x'.repeat(4096) }) + '\n';
    fs.writeFileSync(file, padding + use('t1', 'Read') + padding);
    assert.equal(scan()?.running[0]?.name, 'Read');
    fs.writeFileSync(file, padding + use('t1', 'Edit') + padding);
    fs.utimesSync(file, 1, 1);
    assert.equal(scan()?.running[0]?.name, 'Edit');
  });

  void it('preserves multi-chunk lines and following records', () => {
    const line = JSON.stringify({ type: 'function_call', callId: 'long', padding: '界'.repeat(1 << 20), name: 'Read' });
    fs.writeFileSync(file, line + '\n' + result('long') + use('next', 'Edit'));
    const activity = scan();
    assert.equal(activity?.completed[0]?.name, 'Read');
    assert.equal(activity?.running[0]?.name, 'Edit');
  });

  void it('treats a read error as missing activity', (t) => {
    fs.writeFileSync(file, use('t1', 'Read'));
    assert.equal(scan()?.running.length, 1);
    fs.appendFileSync(file, result('t1'));
    t.mock.method(fs, 'readSync', () => {
      throw new Error('read error');
    });
    assert.equal(scan(), null);
  });
});
