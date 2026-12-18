import type { ColorDepth } from '../domain/types.ts';

type Rgb = readonly [number, number, number];

/**
 * Every color the HUD uses. Brand green and the faint gray are measured from CodeBuddy Code's own TUI (banner,
 * borders, footer hints). Body text keeps the terminal's default foreground so it reads on light themes too.
 */
const PALETTE = {
  /** Identity and success: model, healthy context fill, done glyphs, key labels. */
  brand: [0x28, 0xb8, 0x94],
  /** Lighter brand tint for emphasized values and active work. */
  mint: [0x7d, 0xdc, 0xbf],
  /** Labels, units and secondary text. */
  muted: [0x8b, 0x94, 0x9e],
  /** Separators and empty bar cells. */
  faint: [0x64, 0x68, 0x6c],
  /** Thresholds crossed: context half full, quota running low, slow responses. */
  warning: [0xe8, 0xa8, 0x3a],
  /** Failures and anomalies: failed tools, near-full context, cache drops. */
  danger: [0xf8, 0x51, 0x49],
} as const satisfies Readonly<Record<string, Rgb>>;

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);

function fg([r, g, b]: Rgb): string {
  return `${ESC}[38;2;${r};${g};${b}m`;
}

export const RESET = '\x1b[0m';
export const BOLD = '\x1b[1m';
export const BRAND: string = fg(PALETTE.brand);
export const MINT: string = fg(PALETTE.mint);
export const MUTED: string = fg(PALETTE.muted);
const FAINT: string = fg(PALETTE.faint);
export const WARNING: string = fg(PALETTE.warning);
export const DANGER: string = fg(PALETTE.danger);

export const SEP: string = ` ${FAINT}│${RESET} `;
export const SUB_SEP: string = ` ${FAINT}|${RESET} `;
export const DOT_SEP: string = ` ${FAINT}·${RESET} `;

const BAR_CELLS = 10;
const ANSI_RE = new RegExp(`${ESC}(?:\\[[0-9;]*m|\\][\\s\\S]*?(?:${BEL}|${ESC}\\\\))`, 'g');
const ZERO_WIDTH_RE = /^[\p{Mn}\p{Me}\p{Cf}]$/u;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '');
}

function isWideCodePoint(cp: number): boolean {
  return (
    cp >= 0x1100 &&
    (cp <= 0x115f ||
      cp === 0x2329 ||
      cp === 0x232a ||
      (cp >= 0x2e80 && cp <= 0x3247 && cp !== 0x303f) ||
      (cp >= 0x3250 && cp <= 0x4dbf) ||
      (cp >= 0x4e00 && cp <= 0xa4c6) ||
      (cp >= 0xa960 && cp <= 0xa97c) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe19) ||
      (cp >= 0xfe30 && cp <= 0xfe6b) ||
      (cp >= 0xff01 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1f000 && cp <= 0x3fffd))
  );
}

function charWidth(ch: string): number {
  if (ZERO_WIDTH_RE.test(ch)) return 0;
  return isWideCodePoint(ch.codePointAt(0) ?? 0) ? 2 : 1;
}

export function visibleLen(text: string): number {
  let cols = 0;
  for (const ch of stripAnsi(text)) cols += charWidth(ch);
  return cols;
}

/** Truncates to `maxCols` visible columns with a trailing `…`; styling is dropped when truncation happens. */
export function truncateToWidth(text: string, maxCols: number): string {
  const limit = Math.floor(maxCols);
  if (!Number.isFinite(limit) || limit <= 0) return '';
  if (visibleLen(text) <= limit) return text;
  if (limit === 1) return '…';
  let out = '';
  let cols = 0;
  for (const ch of stripAnsi(text)) {
    const w = charWidth(ch);
    if (cols + w > limit - 1) break;
    out += ch;
    cols += w;
  }
  return `${out}…`;
}

export function colorForUsedPct(pct: number): string {
  if (pct >= 80) return DANGER;
  if (pct >= 50) return WARNING;
  return MINT;
}

export function colorForRemainingPct(pct: number): string {
  if (pct < 20) return DANGER;
  if (pct < 50) return WARNING;
  return MINT;
}

export function renderBar(pct: number): string {
  const clamped = Math.max(0, Math.min(100, pct));
  let filled = Math.round((clamped / 100) * BAR_CELLS);
  if (clamped > 0 && filled === 0) filled = 1;
  const fill = clamped >= 50 ? colorForUsedPct(clamped) : BRAND;
  return `${fill}${'█'.repeat(filled)}${FAINT}${'░'.repeat(BAR_CELLS - filled)}${RESET}`;
}

const CUBE_LEVELS: readonly number[] = [0, 95, 135, 175, 215, 255];
const TRUECOLOR_FG_RE = new RegExp(`${ESC}\\[38;2;(\\d+);(\\d+);(\\d+)m`, 'g');

function distanceSq(a: Rgb, b: Rgb): number {
  return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
}

function nearestCubeStep(value: number): number {
  let best = 0;
  for (let i = 1; i < CUBE_LEVELS.length; i += 1) {
    if (Math.abs((CUBE_LEVELS[i] ?? 0) - value) < Math.abs((CUBE_LEVELS[best] ?? 0) - value)) best = i;
  }
  return best;
}

/** Nearest xterm-256 entry: the 6x6x6 color cube or the 24-step gray ramp, whichever is closer. */
function toXterm256(rgb: Rgb): number {
  const r = nearestCubeStep(rgb[0]);
  const g = nearestCubeStep(rgb[1]);
  const b = nearestCubeStep(rgb[2]);
  const cube: Rgb = [CUBE_LEVELS[r] ?? 0, CUBE_LEVELS[g] ?? 0, CUBE_LEVELS[b] ?? 0];
  const grayStep = Math.max(0, Math.min(23, Math.round((rgb[0] + rgb[1] + rgb[2]) / 3 / 10 - 0.8)));
  const gray = 8 + 10 * grayStep;
  return distanceSq(rgb, cube) <= distanceSq(rgb, [gray, gray, gray]) ? 16 + 36 * r + 6 * g + b : 232 + grayStep;
}

/** Renders the palette's truecolor codes at the terminal's depth: as is, as xterm-256 codes, or not at all. */
export function applyColorDepth(text: string, depth: ColorDepth): string {
  if (depth === 'truecolor') return text;
  if (depth === 'none') return stripAnsi(text);
  return text.replace(TRUECOLOR_FG_RE, (_match, r: string, g: string, b: string) => {
    return `${ESC}[38;5;${toXterm256([Number(r), Number(g), Number(b)])}m`;
  });
}
