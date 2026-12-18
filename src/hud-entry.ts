#!/usr/bin/env node
import { rememberFrame } from './collectors/last-frame.ts';
import { collectRenderInput } from './collectors/render-input.ts';
import { parseStdin, projectDirOf } from './collectors/stdin.ts';
import { colorDepth, controllingTtyColumns, resolveTermWidth } from './platform/terminal.ts';
import { formatErrorLine, formatHud } from './render/format-hud.ts';

const STDIN_TIMEOUT_MS = 2_000;
const MAX_STDIN_BYTES = 1 << 20;

function readStdin(): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const finish = (): void => {
      clearTimeout(timer);
      process.stdin.removeAllListeners();
      // After a timeout the host may still hold the pipe open; a paused stdin would keep the process alive.
      process.stdin.destroy();
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    const timer = setTimeout(finish, STDIN_TIMEOUT_MS);
    process.stdin.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size <= MAX_STDIN_BYTES) chunks.push(chunk);
    });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
  });
}

async function main(): Promise<void> {
  const raw = await readStdin();
  const env = process.env;
  let lines: string[];
  try {
    const data = parseStdin(raw);
    const termWidth = resolveTermWidth(env, controllingTtyColumns());
    const nowMs = Date.now();
    const projectDir = projectDirOf(data);
    if (projectDir !== undefined) rememberFrame({ stdin: raw, termWidth, atMs: nowMs }, projectDir, env);
    const input = collectRenderInput(data, { env, nowMs, termWidth });
    lines = formatHud(input, { colorDepth: colorDepth(env) });
  } catch (error) {
    // The host shows whatever we print; a one-line hint beats a blank or crashing status line.
    lines = [formatErrorLine(error)];
  }
  process.stdout.write(lines.length > 0 ? `${lines.join('\n')}\n` : '');
}

await main();
