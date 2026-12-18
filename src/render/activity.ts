import { fmtDuration } from '../domain/format.ts';
import { truncateText } from '../domain/text.ts';
import type {
  AgentEntry,
  CountEntry,
  HudRenderInput,
  McpServerEntry,
  RunningTool,
  TranscriptActivity,
} from '../domain/types.ts';
import { BRAND, DANGER, MINT, MUTED, RESET, SEP, SUB_SEP, truncateToWidth, visibleLen } from './ansi.ts';
import { packLine, type Packable, plainItem } from './pack-line.ts';

const MAX_RUNNING_TOOLS = 2;
const MIN_TOOL_COLS = 4;
const MAX_TOOL_ITEMS = 10;
const MAX_NAME_ITEMS = 8;
const MAX_TODO_LEN = 60;
const MAX_AGENT_DESC_LEN = 28;

const RUNNING = `${MINT}◐${RESET}`;
const DONE = `${BRAND}✓${RESET}`;
const FAILED = `${DANGER}✗${RESET}`;
const IN_PROGRESS = `${MINT}▸${RESET}`;

function runningToolItem(tool: RunningTool): Packable {
  const name = tool.name;
  const full = tool.target.length > 0 ? `${RUNNING} ${name}${MUTED}: ${tool.target}${RESET}` : `${RUNNING} ${name}`;
  return {
    full,
    fit: (maxCols) => {
      const nameCols = visibleLen(tool.name);
      if (tool.target.length > 0 && maxCols - nameCols - 4 >= 4) {
        return `${RUNNING} ${name}${MUTED}: ${truncateToWidth(tool.target, maxCols - nameCols - 4)}${RESET}`;
      }
      return `${RUNNING} ${truncateToWidth(tool.name, Math.max(1, maxCols - 2))}`;
    },
  };
}

function completedToolItem(entry: CountEntry): Packable {
  const glyph = entry.errors > 0 ? FAILED : DONE;
  const partial = entry.errors > 0 && entry.errors < entry.count ? ` (${entry.errors} failed)` : '';
  return plainItem(`${glyph} ${entry.name} ${MUTED}×${entry.count}${partial}${RESET}`);
}

export function buildToolsLine(activity: TranscriptActivity | null, budget: number): string {
  if (!activity) return '';
  const hiddenRunning = activity.running.length - MAX_RUNNING_TOOLS;
  const suffix = hiddenRunning > 0 ? `${MUTED} (+${hiddenRunning} running)${RESET}` : '';
  const room = budget - visibleLen(suffix);
  const completed = activity.completed.map(completedToolItem);
  if (hiddenRunning > 0 && room < MIN_TOOL_COLS) {
    return packLine('', SUB_SEP, [...activity.running.map(runningToolItem), ...completed], budget, MAX_RUNNING_TOOLS);
  }
  const items = [...activity.running.slice(0, MAX_RUNNING_TOOLS).map(runningToolItem), ...completed];
  return packLine('', SUB_SEP, items, room, MAX_TOOL_ITEMS) + suffix;
}

export function buildSkillsLine(activity: TranscriptActivity | null, budget: number): string {
  const skills = activity?.skills ?? [];
  if (skills.length === 0) return '';
  const items = skills.map((s) => plainItem(`${s.name}${s.count > 1 ? ` ${MUTED}×${s.count}${RESET}` : ''}`));
  return packLine(`${DONE} Skills ${MUTED}(${skills.length}):${RESET} `, ', ', items, budget, MAX_NAME_ITEMS);
}

function mcpGlyph(server: McpServerEntry): string {
  if (server.running > 0) return `${RUNNING} `;
  return server.lastError ? `${FAILED} ` : '';
}

export function buildMcpsLine(activity: TranscriptActivity | null, budget: number): string {
  const mcps = activity?.mcps ?? [];
  if (mcps.length === 0) return '';
  const head = mcps.some((m) => m.running > 0) ? RUNNING : mcps.some((m) => m.lastError) ? FAILED : DONE;
  const items = mcps.map((m) => plainItem(`${mcpGlyph(m)}${m.name}`));
  return packLine(`${head} MCPs ${MUTED}(${mcps.length}):${RESET} `, ', ', items, budget, MAX_NAME_ITEMS);
}

function agentGlyph(agent: AgentEntry): string {
  if (agent.status === 'running') return RUNNING;
  return agent.status === 'error' ? FAILED : DONE;
}

function agentItem(agent: AgentEntry, nowMs: number): Packable {
  const desc =
    agent.description.length > 0 ? `${MUTED}: ${truncateText(agent.description, MAX_AGENT_DESC_LEN)}${RESET}` : '';
  const elapsedMs = (agent.endMs ?? nowMs) - agent.startMs;
  const elapsed = elapsedMs >= 1000 ? ` ${MUTED}${fmtDuration(elapsedMs / 1000)}${RESET}` : '';
  const bg = agent.background ? `${MUTED}&${RESET}` : '';
  const name = `${agent.type}${bg}`;
  return {
    full: `${agentGlyph(agent)} ${name}${desc}${elapsed}`,
    fit: (maxCols) => `${agentGlyph(agent)} ${truncateToWidth(agent.type, Math.max(1, maxCols - 2))}`,
  };
}

/** Running agents first, then the most recently finished. */
function orderAgents(agents: readonly AgentEntry[]): AgentEntry[] {
  const running = agents.filter((a) => a.status === 'running').sort((a, b) => b.startMs - a.startMs);
  const finished = agents
    .filter((a) => a.status !== 'running')
    .sort((a, b) => (b.endMs ?? b.startMs) - (a.endMs ?? a.startMs));
  return [...running, ...finished];
}

export function buildAgentsLine(input: HudRenderInput, budget: number): string {
  const agents = input.activity?.agents ?? [];
  const max = input.config.maxAgentChips;
  if (agents.length === 0 || max <= 0) return '';
  const running = agents.filter((a) => a.status === 'running').length;
  const head = running > 0 ? RUNNING : agents.some((a) => a.status === 'error') ? FAILED : DONE;
  const prefix = `${head} Agents ${MUTED}(${running}/${agents.length}):${RESET} `;
  const items = orderAgents(agents).map((a) => agentItem(a, input.nowMs));
  return packLine(prefix, SUB_SEP, items, budget, max);
}

export function buildTodosLine(activity: TranscriptActivity | null, budget: number): string {
  const todos = activity?.todos ?? [];
  if (todos.length === 0) return '';
  const done = todos.filter((t) => t.status === 'completed').length;
  const progress = `${MUTED}(${done}/${todos.length})${RESET}`;
  const current = todos.find((t) => t.status === 'in_progress');
  if (current) {
    return truncateToWidth(`${IN_PROGRESS} ${truncateText(current.content, MAX_TODO_LEN)} ${progress}`, budget);
  }
  const label = done === todos.length ? `${DONE} All todos complete` : `${IN_PROGRESS} Todos`;
  return truncateToWidth(`${label} ${progress}`, budget);
}

interface SummaryChip {
  readonly text: string;
  readonly weight: number;
}

/** One-row summary for `full`: chips ordered by attention (running, failed, then the rest). */
export function buildActivitySummaryLine(input: HudRenderInput, budget: number): string {
  const activity = input.activity;
  if (!activity) return '';
  const chips: SummaryChip[] = [];
  const toolCalls = activity.completed.reduce((sum, t) => sum + t.count, 0) + activity.running.length;
  if (toolCalls > 0) {
    const running = activity.running[0];
    const errors = activity.completed.reduce((sum, t) => sum + t.errors, 0);
    const glyph = running ? RUNNING : errors > 0 ? FAILED : DONE;
    const partial = !running && errors > 0 && errors < toolCalls ? `, ${errors} failed` : '';
    const label = running ? `${MUTED}:${RESET} ${MINT}${running.name}${RESET}` : '';
    chips.push({
      text: `${glyph} Tools ${MUTED}(${toolCalls}${partial})${RESET}${label}`,
      weight: running ? 3 : errors > 0 ? 2 : 0,
    });
  }
  if (activity.mcps.length > 0) {
    const run = activity.mcps.some((m) => m.running > 0);
    const err = activity.mcps.some((m) => m.lastError);
    const glyph = run ? RUNNING : err ? FAILED : DONE;
    chips.push({ text: `${glyph} MCPs ${MUTED}(${activity.mcps.length})${RESET}`, weight: run ? 3 : err ? 2 : 0 });
  }
  if (activity.agents.length > 0) {
    const running = activity.agents.filter((a) => a.status === 'running').length;
    const err = activity.agents.some((a) => a.status === 'error');
    const glyph = running > 0 ? RUNNING : err ? FAILED : DONE;
    chips.push({
      text: `${glyph} Agents ${MUTED}(${running}/${activity.agents.length})${RESET}`,
      weight: running > 0 ? 3 : err ? 2 : 0,
    });
  }
  if (activity.skills.length > 0)
    chips.push({ text: `${DONE} Skills ${MUTED}(${activity.skills.length})${RESET}`, weight: 0 });
  const todos = activity.todos;
  if (todos.length > 0) {
    const done = todos.filter((t) => t.status === 'completed').length;
    const glyph = done === todos.length ? DONE : IN_PROGRESS;
    chips.push({ text: `${glyph} Todos ${MUTED}${done}/${todos.length}${RESET}`, weight: done < todos.length ? 1 : 0 });
  }
  const ordered = chips.map((c, i) => ({ ...c, i })).sort((a, b) => b.weight - a.weight || a.i - b.i);
  return packLine(
    '',
    SEP,
    ordered.map((c) => plainItem(c.text)),
    budget,
  );
}
