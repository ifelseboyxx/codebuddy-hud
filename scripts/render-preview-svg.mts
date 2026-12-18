import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defaultConfig } from '../src/domain/config.ts';
import { isMainEntry } from '../src/platform/main-entry.ts';
import { formatHud } from '../src/render/format-hud.ts';
import { previewFixture } from '../src/render/preview-fixture.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Fixed clock so the committed asset is reproducible.
const PREVIEW_NOW_MS = Date.UTC(2026, 11, 3, 12, 0, 0);
// Wide enough for the identity row to keep its Credits segment.
const COLS = 132;
const CHAR_W = 8.1;
const LINE_H = 20;
const FONT_SIZE = 13.5;
const PAD_X = 22;
const TITLE_BAR_H = 34;
const PAD_TOP = 16;
const PAD_BOTTOM = 14;
const FONT_FAMILY = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

// CodeBuddy Code's own TUI colors, measured from a live session (truecolor SGR in its output).
const HOST = {
  background: '#272B32',
  chrome: '#1F2228',
  outline: '#3A3F47',
  brand: '#28B894',
  secondary: '#B8BFC5',
  hint: '#64686C',
  text: '#E6EDF3',
  footerModel: '#FFC107',
  key: '#F5F5F5',
} as const;

const BANNER_ROWS = 10;
const BANNER_DIVIDER_COL = 36;
// The host banner's pixel mascot: [row, startCol, width] runs of full blocks inside the left panel.
const MASCOT_RUNS: ReadonlyArray<readonly [number, number, number]> = [
  [2, 11, 4],
  [2, 23, 4],
  [3, 11, 16],
  [4, 9, 4],
  [4, 25, 4],
  [5, 9, 4],
  [5, 15, 2],
  [5, 21, 2],
  [5, 25, 4],
  [6, 9, 4],
  [6, 15, 2],
  [6, 21, 2],
  [6, 25, 4],
  [7, 9, 4],
  [7, 25, 4],
  [8, 11, 16],
];

interface Span {
  readonly text: string;
  readonly fill: string;
  readonly bold?: boolean;
  readonly dim?: boolean;
}

const SGR_RE = new RegExp(`${String.fromCharCode(0x1b)}\\[([0-9;]*)m`, 'g');

function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function hex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/** Splits one truecolor HUD row into spans, as the host's terminal would color it. */
function ansiSpans(line: string): Span[] {
  const spans: Span[] = [];
  let fill: string = HOST.text;
  let bold = false;
  let cursor = 0;
  const flush = (text: string): void => {
    if (text.length > 0) spans.push({ text, fill, bold });
  };
  for (const match of line.matchAll(SGR_RE)) {
    flush(line.slice(cursor, match.index));
    cursor = match.index + match[0].length;
    const codes = (match[1] ?? '').split(';').map(Number);
    for (let i = 0; i < codes.length; i += 1) {
      const code = codes[i];
      if (code === 0) {
        fill = HOST.text;
        bold = false;
      } else if (code === 1) bold = true;
      else if (code === 22) bold = false;
      else if (code === 39) fill = HOST.text;
      else if (code === 38 && codes[i + 1] === 2) {
        fill = hex(codes[i + 2] ?? 0, codes[i + 3] ?? 0, codes[i + 4] ?? 0);
        i += 4;
      }
    }
  }
  flush(line.slice(cursor));
  return spans;
}

function x(col: number): number {
  return PAD_X + col * CHAR_W;
}

function rowTop(row: number): number {
  return TITLE_BAR_H + PAD_TOP + row * LINE_H;
}

function textRow(row: number, col: number, spans: readonly Span[], anchor: 'start' | 'end' = 'start'): string {
  const body = spans
    .map((s) => {
      const weight = s.bold === true ? ' font-weight="700"' : '';
      const opacity = s.dim === true ? ' fill-opacity="0.6"' : '';
      return `<tspan fill="${s.fill}"${weight}${opacity}>${escapeXml(s.text)}</tspan>`;
    })
    .join('');
  const baseline = rowTop(row) + LINE_H * 0.72;
  const anchorAttr = anchor === 'end' ? ' text-anchor="end"' : '';
  return `  <text x="${x(col).toFixed(1)}" y="${baseline.toFixed(1)}"${anchorAttr} xml:space="preserve">${body}</text>`;
}

function hRule(row: number, fromCol: number, toCol: number): string {
  const y = rowTop(row) + LINE_H / 2;
  return `  <line x1="${x(fromCol).toFixed(1)}" y1="${y}" x2="${x(toCol).toFixed(1)}" y2="${y}" stroke="${HOST.brand}" stroke-width="1.2"/>`;
}

/** The host's startup banner: rounded brand-green box, title on the top edge, mascot and tips panels. */
function banner(): string[] {
  const top = rowTop(0) + LINE_H / 2;
  const bottom = rowTop(BANNER_ROWS - 1) + LINE_H / 2;
  const left = x(0.5);
  const right = x(COLS - 0.5);
  const divider = x(BANNER_DIVIDER_COL + 0.5);
  const title: Span[] = [
    { text: ' CodeBuddy Code ', fill: HOST.brand },
    { text: 'v2.191.3 ', fill: HOST.secondary },
  ];
  const titleWidth = (title.reduce((n, s) => n + s.text.length, 0) + 0.2) * CHAR_W;
  const mascot = MASCOT_RUNS.map(
    ([row, col, width]) =>
      `  <rect x="${x(col).toFixed(1)}" y="${rowTop(row)}" width="${(width * CHAR_W).toFixed(1)}" height="${LINE_H}" fill="${HOST.brand}"/>`,
  );
  const panel = BANNER_DIVIDER_COL + 2;
  return [
    `  <rect x="${left.toFixed(1)}" y="${top}" width="${(right - left).toFixed(1)}" height="${bottom - top}" rx="7" fill="none" stroke="${HOST.brand}" stroke-width="1.2"/>`,
    `  <line x1="${divider.toFixed(1)}" y1="${top}" x2="${divider.toFixed(1)}" y2="${bottom}" stroke="${HOST.brand}" stroke-width="1.2"/>`,
    `  <rect x="${x(4).toFixed(1)}" y="${top - 4}" width="${titleWidth.toFixed(1)}" height="8" fill="${HOST.background}"/>`,
    textRow(0, 4, title),
    ...mascot,
    textRow(1, panel, [{ text: 'Tips for getting started', fill: HOST.brand }]),
    textRow(2, panel, [
      { text: 'Shift + Enter to add a new line (run /terminal-setup if not working)', fill: HOST.text },
    ]),
    textRow(3, panel, [{ text: 'Press / to use commands, @ to mention files.', fill: HOST.text }]),
    hRule(4, panel, COLS - 2),
    textRow(5, panel, [{ text: 'Recent activity', fill: HOST.brand }]),
    textRow(6, panel, [{ text: 'No recent activity', fill: HOST.secondary }]),
    hRule(7, panel, COLS - 2),
    textRow(8, panel, [{ text: '~/work/codebuddy-hud', fill: HOST.text }]),
  ];
}

/** Prompt box, the HUD rows the host draws under it, and the host's own footer. */
function session(hudLines: readonly string[], firstRow: number): string[] {
  const prompt = firstRow + 1;
  const cursorX = x(2 + 'Restyle the status line in CodeBuddy green'.length);
  const hudRow = prompt + 2;
  const footerRow = hudRow + hudLines.length;
  return [
    hRule(firstRow, 0, COLS),
    textRow(prompt, 0, [
      { text: '> ', fill: HOST.secondary },
      { text: 'Restyle the status line in CodeBuddy green', fill: HOST.text },
    ]),
    `  <rect x="${cursorX.toFixed(1)}" y="${rowTop(prompt) + 2}" width="${CHAR_W.toFixed(1)}" height="${LINE_H - 4}" fill="${HOST.text}" fill-opacity="0.85"/>`,
    hRule(prompt + 1, 0, COLS),
    ...hudLines.map((line, i) => textRow(hudRow + i, 0, ansiSpans(line))),
    textRow(footerRow, 0, [
      { text: 'glm-5.4 xhigh', fill: HOST.footerModel },
      { text: ' · ', fill: HOST.text },
      { text: '←', fill: HOST.key, bold: true },
      { text: ' for agents', fill: HOST.hint },
      { text: ' · ', fill: HOST.text },
      { text: '?', fill: HOST.key, bold: true },
      { text: ' for shortcuts', fill: HOST.hint },
    ]),
    textRow(
      footerRow,
      COLS,
      [
        { text: 'Thinking on ', fill: HOST.brand },
        { text: '(⌥T to toggle)', fill: HOST.brand, dim: true },
      ],
      'end',
    ),
  ];
}

export function buildPreviewSvg(): string {
  const fixture = previewFixture(PREVIEW_NOW_MS);
  const input = { ...fixture, config: defaultConfig('full'), termWidth: COLS, nowMs: PREVIEW_NOW_MS };
  const hudLines = formatHud(input, { colorDepth: 'truecolor' });
  const sessionRow = BANNER_ROWS + 1;
  const rows = sessionRow + 3 + hudLines.length + 1;
  const width = Math.ceil(PAD_X * 2 + COLS * CHAR_W);
  const height = Math.ceil(TITLE_BAR_H + PAD_TOP + rows * LINE_H + PAD_BOTTOM);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="codebuddy-hud status line under the prompt of a CodeBuddy Code session">`,
    `  <rect width="${width}" height="${height}" rx="10" fill="${HOST.background}"/>`,
    `  <path d="M10 0H${width - 10}A10 10 0 0 1 ${width} 10V${TITLE_BAR_H}H0V10A10 10 0 0 1 10 0Z" fill="${HOST.chrome}"/>`,
    `  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" fill="none" stroke="${HOST.outline}"/>`,
    '  <circle cx="20" cy="17" r="5.5" fill="#FF5F57"/>',
    '  <circle cx="38" cy="17" r="5.5" fill="#FEBC2E"/>',
    '  <circle cx="56" cy="17" r="5.5" fill="#28C840"/>',
    `  <text x="${width / 2}" y="21.5" text-anchor="middle" fill="${HOST.hint}" font-family="${FONT_FAMILY}" font-size="12">codebuddy — ~/work/codebuddy-hud</text>`,
    `  <g font-family="${FONT_FAMILY}" font-size="${FONT_SIZE}">`,
    ...banner(),
    ...session(hudLines, sessionRow),
    '  </g>',
    '</svg>',
    '',
  ].join('\n');
}

if (isMainEntry(import.meta.url)) {
  const outPath = path.join(REPO_ROOT, 'assets', 'preview.svg');
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, buildPreviewSvg(), 'utf8');
  process.stdout.write(`[OK] wrote ${outPath}\n`);
}
