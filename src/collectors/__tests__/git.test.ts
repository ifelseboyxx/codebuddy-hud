import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { countBufferLines, countUntrackedLines, extractUntrackedPaths, unquoteGitPath } from '../git-untracked.ts';
import { parseNumstat, parsePorcelainV2 } from '../git.ts';

void describe('git parsing', () => {
  void it('parses porcelain v2 branch, deduplicated changedFiles, ahead/behind and stash', () => {
    const out = [
      '# branch.oid 0123456789abcdef',
      '# branch.head main',
      '# branch.upstream origin/main',
      '# branch.ab +2 -1',
      '# stash 3',
      '1 MM N... 100644 100644 100644 a b src/both.ts',
      '1 .M N... 100644 100644 100644 a b src/modified.ts',
      '1 D. N... 100644 000000 000000 a b src/deleted.ts',
      '2 R. N... 100644 100644 100644 a b R100 new.ts\told.ts',
      'u UU N... 100644 100644 100644 100644 a b c conflict.ts',
      '? notes.md',
    ].join('\n');
    assert.deepEqual(parsePorcelainV2(out), {
      branch: 'main',
      dirty: true,
      changedFiles: 6,
      staged: 3,
      modified: 2,
      deleted: 1,
      renamed: 1,
      untracked: 1,
      conflicted: 1,
      stash: 3,
      ahead: 2,
      behind: 1,
    });
  });

  void it('shows an @-prefixed short sha when detached and reports clean trees', () => {
    const info = parsePorcelainV2('# branch.oid 0123456789abcdef\n# branch.head (detached)\n');
    assert.equal(info?.branch, '@0123456');
    assert.equal(info?.dirty, false);
    assert.equal(info?.changedFiles, 0);
    assert.equal(parsePorcelainV2(''), null);
  });

  void it('sums numstat and treats binary files as zero', () => {
    assert.deepEqual(parseNumstat('10\t2\ta.ts\n-\t-\timg.png\n3\t0\tb.ts\n'), { added: 13, deleted: 2 });
  });
});

void describe('git untracked helpers', () => {
  void it('unquotes C-escaped git paths including UTF-8 octal bytes and non-BMP characters', () => {
    assert.equal(unquoteGitPath('plain.ts'), 'plain.ts');
    assert.equal(unquoteGitPath('"dir/a b.ts"'), 'dir/a b.ts');
    assert.equal(unquoteGitPath('"\\344\\270\\255\\346\\226\\207.txt"'), '中文.txt');
    const nonBmp = String.fromCodePoint(0x20000);
    assert.equal(unquoteGitPath(`"tab\\t${nonBmp}.txt"`), `tab\t${nonBmp}.txt`);
    assert.deepEqual(extractUntrackedPaths('1 .M x\n? a.ts\n? "b c.ts"\n? dir/\n'), ['a.ts', 'b c.ts']);
  });

  void it('matches git diff newline semantics and ignores binary buffers', () => {
    assert.equal(countBufferLines(Buffer.from('')), 0);
    assert.equal(countBufferLines(Buffer.from('one')), 1);
    assert.equal(countBufferLines(Buffer.from('one\n')), 1);
    assert.equal(countBufferLines(Buffer.from('one\ntwo')), 2);
    assert.equal(countBufferLines(Buffer.from('one\ntwo\n')), 2);
    assert.equal(countBufferLines(Buffer.from([0x61, 0x00, 0x0a, 0x62])), 0);
  });

  void it('counts untracked text files including ..-prefixed names while refusing symlinks, dir escapes, binaries, traversal, and oversized files', () => {
    const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'codebuddy-hud-untracked-'));
    const root = path.join(sandbox, 'repo');
    const outsideDir = path.join(sandbox, 'outside');
    fs.mkdirSync(root);
    fs.mkdirSync(outsideDir);
    const outside = path.join(outsideDir, 'secret.txt');
    try {
      fs.writeFileSync(path.join(root, 'ok.ts'), 'a\nb\nc\n');
      fs.writeFileSync(path.join(root, '..env'), 'KEY=1\n');
      fs.writeFileSync(path.join(root, 'bin.dat'), Buffer.from([1, 0, 2, 10]));
      fs.writeFileSync(path.join(root, 'big.txt'), 'x\n'.repeat(200_000));
      fs.writeFileSync(outside, 'secret1\nsecret2\n');
      if (process.platform !== 'win32') {
        fs.symlinkSync(outside, path.join(root, 'link.txt'));
        fs.symlinkSync(outsideDir, path.join(root, 'dirlink'));
      }
      const relOutside = path.relative(root, outside);
      assert.equal(countUntrackedLines(root, ['ok.ts', '..env']), 4);
      assert.equal(
        countUntrackedLines(root, [
          'ok.ts',
          '..env',
          'bin.dat',
          'big.txt',
          'link.txt',
          'dirlink/secret.txt',
          relOutside,
        ]),
        4,
      );
    } finally {
      fs.rmSync(sandbox, { recursive: true, force: true });
    }
  });
});
