import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { isFiniteNum, isRecord } from '../domain/guards.ts';
import type { TranscriptActivity } from '../domain/types.ts';
import { readJsonQuiet, realpathStrictSync, withRegularFile, writeFileAtomic } from '../platform/atomic-fs.ts';
import { cacheKey } from '../platform/cache-key.ts';
import { isInside } from '../platform/paths.ts';
import { emptyParserState, PARSER_STATE_VERSION, type ParserState, parseParserState } from './parser-state.ts';
import { toActivity, TranscriptParser } from './transcript-parser.ts';

const CHUNK_BYTES = 1 << 20;
const BOUNDARY_BYTES = 4096;
const NEWLINE = 0x0a;

interface ScanCache {
  readonly v: number;
  readonly dev: number;
  readonly size: number;
  readonly mtimeMs: number;
  readonly boundary: string;
  readonly ino: number;
  readonly offset: number;
  readonly state: ParserState;
}

export interface TranscriptScanOptions {
  readonly transcriptPath: string;
  /** CodeBuddy config dir; transcripts outside it are ignored. */
  readonly trustedRoot: string;
  readonly cacheDir: string | null;
  readonly nowMs: number;
}

function cacheFileFor(cacheDir: string, realPath: string): string {
  return path.join(cacheDir, `transcript-${cacheKey(realPath)}.json`);
}

function boundaryHash(fd: number, offset: number): string {
  // An in-place rewrite can change the first request and grow past an unchanged tail.
  const length = Math.min(2 * BOUNDARY_BYTES, offset);
  const head = offset === length ? length : BOUNDARY_BYTES;
  const tail = length - head;
  const bytes = Buffer.alloc(length);
  if (
    (head > 0 && fs.readSync(fd, bytes, 0, head, 0) !== head) ||
    (tail > 0 && fs.readSync(fd, bytes, head, tail, offset - tail) !== tail)
  ) {
    throw new Error('Transcript changed while reading the scan boundary');
  }
  return createHash('sha256').update(bytes).digest('hex');
}

function loadCache(file: string, fd: number, stat: fs.Stats): ScanCache | null {
  const raw = readJsonQuiet(file);
  if (!isRecord(raw) || raw.v !== PARSER_STATE_VERSION || raw.ino !== stat.ino || raw.dev !== stat.dev) return null;
  const { size, offset, boundary, mtimeMs } = raw;
  if (!isFiniteNum(size) || !Number.isSafeInteger(size) || size > stat.size) return null;
  if (!isFiniteNum(mtimeMs) || (size === stat.size && mtimeMs !== stat.mtimeMs)) return null;
  if (!isFiniteNum(offset) || !Number.isSafeInteger(offset) || offset < 0 || offset > size) return null;
  if (boundary !== boundaryHash(fd, offset)) return null;
  const state = parseParserState(raw.state);
  return state === null
    ? null
    : { v: PARSER_STATE_VERSION, dev: stat.dev, ino: stat.ino, size, mtimeMs, boundary, offset, state };
}

/** Feeds complete lines in [offset, size) to the parser; returns the offset after the last newline. */
function scanFrom(fd: number, offset: number, size: number, parser: TranscriptParser): number {
  const buf = Buffer.alloc(Math.min(CHUNK_BYTES, size - offset));
  const fragments: Buffer[] = [];
  let pos = offset;
  let consumed = offset;
  while (pos < size) {
    const read = fs.readSync(fd, buf, 0, Math.min(CHUNK_BYTES, size - pos), pos);
    if (read <= 0) throw new Error('Transcript truncated while scanning');
    const chunk = buf.subarray(0, read);
    let start = 0;
    let nl = chunk.indexOf(NEWLINE);
    while (nl !== -1) {
      const tail = chunk.subarray(start, nl);
      const line = fragments.length === 0 ? tail : Buffer.concat([...fragments, tail]);
      parser.line(line.toString('utf8'));
      fragments.length = 0;
      start = nl + 1;
      consumed = pos + start;
      nl = chunk.indexOf(NEWLINE, start);
    }
    if (start < read) fragments.push(Buffer.from(chunk.subarray(start)));
    pos += read;
  }
  return consumed;
}

/** Incremental, read-only transcript scan. Returns `null` when the transcript is unusable. */
export function collectTranscript(options: TranscriptScanOptions): TranscriptActivity | null {
  const realPath = realpathStrictSync(options.transcriptPath);
  const realRoot = realpathStrictSync(options.trustedRoot);
  if (realPath === null || realRoot === null || !isInside(realRoot, realPath) || !realPath.endsWith('.jsonl'))
    return null;

  return withRegularFile(realPath, (fd, stat) => {
    const cacheFile = options.cacheDir === null ? null : cacheFileFor(options.cacheDir, realPath);
    const cached = cacheFile === null ? null : loadCache(cacheFile, fd, stat);
    const parser = new TranscriptParser(cached?.state ?? emptyParserState(), options.nowMs);
    const offset = scanFrom(fd, cached?.offset ?? 0, stat.size, parser);
    if (cacheFile !== null && stat.size !== cached?.size) {
      const next: ScanCache = {
        v: PARSER_STATE_VERSION,
        dev: stat.dev,
        ino: stat.ino,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        boundary: boundaryHash(fd, offset),
        offset,
        state: parser.state,
      };
      try {
        writeFileAtomic(cacheFile, JSON.stringify(next));
      } catch {
        // Cache persistence is best-effort; the next tick rescans.
      }
    }
    return toActivity(parser.state);
  });
}
