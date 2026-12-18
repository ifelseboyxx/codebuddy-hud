import type { LineId } from '../domain/config.ts';
import { errorMessage } from '../domain/guards.ts';
import { sanitizeTerminalLabel, truncateText } from '../domain/text.ts';
import type { ColorDepth, HudRenderInput } from '../domain/types.ts';
import {
  buildActivitySummaryLine,
  buildAgentsLine,
  buildMcpsLine,
  buildSkillsLine,
  buildTodosLine,
  buildToolsLine,
} from './activity.ts';
import { applyColorDepth } from './ansi.ts';
import { lineBudget } from './context.ts';
import { buildIdentityLine } from './identity.ts';
import { buildUsageLine } from './usage.ts';

const MAX_ERROR_LINE_LEN = 120;

type LineRenderer = (input: HudRenderInput, budget: number) => string;

const LINE_RENDERERS: Readonly<Record<LineId, LineRenderer>> = {
  identity: (input) => buildIdentityLine(input),
  usage: (input) => buildUsageLine(input),
  activity: (input, budget) => buildActivitySummaryLine(input, budget),
  tools: (input, budget) => buildToolsLine(input.activity, budget),
  skills: (input, budget) => buildSkillsLine(input.activity, budget),
  mcps: (input, budget) => buildMcpsLine(input.activity, budget),
  agents: (input, budget) => buildAgentsLine(input, budget),
  todos: (input, budget) => buildTodosLine(input.activity, budget),
};

export interface FormatOptions {
  readonly colorDepth: ColorDepth;
}

/** Renders the configured line modules in order; empty lines collapse. Pure. */
export function formatHud(input: HudRenderInput, options: FormatOptions = { colorDepth: 'truecolor' }): string[] {
  const budget = lineBudget(input.termWidth);
  const lines: string[] = [];
  for (const id of input.config.lines) {
    const line = LINE_RENDERERS[id](input, budget);
    if (line.length > 0) lines.push(applyColorDepth(line, options.colorDepth));
  }
  return lines;
}

/** One-row hint for a failed render. Error messages can quote paths and transcript text, so it is sanitized too. */
export function formatErrorLine(error: unknown): string {
  return truncateText(sanitizeTerminalLabel(`codebuddy-hud: ${errorMessage(error)}`), MAX_ERROR_LINE_LEN);
}
