import fs from 'node:fs';
import tty from 'node:tty';

import { DEFAULT_TERM_WIDTH } from '../domain/config.ts';
import type { ColorDepth } from '../domain/types.ts';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * `CODEBUDDY_HUD_WIDTH` wins, then the terminal's live width, then `COLUMNS`, then the default.
 * The host passes no `COLUMNS` and draws the rows flush left, so no padding is subtracted.
 */
export function resolveTermWidth(env: Env, ttyColumns: number | undefined): number {
  const override = Number.parseInt(env.CODEBUDDY_HUD_WIDTH ?? '', 10);
  if (override > 0) return override;
  if (ttyColumns !== undefined && ttyColumns > 0) return ttyColumns;
  const columns = Number.parseInt(env.COLUMNS ?? '', 10);
  if (columns > 0) return columns;
  return DEFAULT_TERM_WIDTH;
}

/**
 * Width of the controlling terminal. The statusLine child gets pipes, not the TTY, but it still shares the
 * host's terminal, so `/dev/tty` reports the live width (under 1 ms). Hosts without a terminal yield `undefined`.
 */
export function controllingTtyColumns(): number | undefined {
  let fd: number;
  try {
    fd = fs.openSync('/dev/tty', 'r');
  } catch {
    return undefined;
  }
  let stream: tty.WriteStream | undefined;
  try {
    if (!tty.isatty(fd)) return undefined;
    stream = new tty.WriteStream(fd);
    return stream.columns > 0 ? stream.columns : undefined;
  } catch {
    return undefined;
  } finally {
    if (stream !== undefined) stream.destroy();
    else fs.closeSync(fd);
  }
}

/** `NO_COLOR` or a dumb terminal disables color; truecolor only when the terminal advertises it via `COLORTERM`. */
export function colorDepth(env: Env): ColorDepth {
  if (env.NO_COLOR !== undefined || env.TERM === 'dumb') return 'none';
  const advertised = env.COLORTERM?.trim().toLowerCase();
  return advertised === 'truecolor' || advertised === '24bit' ? 'truecolor' : 'ansi256';
}
