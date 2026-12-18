import { dictionary, isArrayOf, isFiniteNum, isRecord, isRecordOf } from '../domain/guards.ts';
import { sanitizeTerminalLabel, truncateText } from '../domain/text.ts';
import type { AgentEntry, TodoItem, TodoStatus } from '../domain/types.ts';
import { emptyRequestPerf, parseRequestPerf, type RequestPerfState } from './request-perf.ts';

// v0.1.0: replay older transcripts because v2 omitted pending task calls and truncated quota model IDs.
export const PARSER_STATE_VERSION = 3;

export const MAX_LABEL_LEN = 64;
export const MAX_TARGET_LEN = 40;
export const MAX_TODO_LEN = 120;

const AGENT_STATUSES: readonly unknown[] = ['running', 'completed', 'error'] satisfies AgentEntry['status'][];
const TODO_STATUSES: readonly unknown[] = ['pending', 'in_progress', 'completed'] satisfies TodoStatus[];

type PendingCall =
  | 'todo'
  | {
      name: string;
      target: string;
      startMs: number;
      mcp: string | null;
    };

export interface Counter {
  count: number;
  errors: number;
  lastMs: number;
}

interface McpCounter extends Counter {
  lastError: boolean;
}

export interface MutableAgent {
  id: string;
  type: string;
  description: string;
  model: string;
  status: AgentEntry['status'];
  background: boolean;
  startMs: number;
  endMs: number | null;
}

/** JSON-serializable parser state, persisted between statusline ticks. */
export interface ParserState {
  v: number;
  pending: Record<string, PendingCall>;
  tools: Record<string, Counter>;
  skills: Record<string, Counter>;
  /** Skills the user typed in the current prompt; the model's `Skill` call that loads one is not a second use. */
  typedSkills: string[];
  mcps: Record<string, McpCounter>;
  agents: MutableAgent[];
  todos: TodoItem[];
  taskIds: Record<string, number>;
  compactions: number;
  lastCompactionId: string | null;
  perf: RequestPerfState;
}

export function emptyParserState(): ParserState {
  return {
    v: PARSER_STATE_VERSION,
    pending: dictionary(),
    tools: dictionary(),
    skills: dictionary(),
    typedSkills: [],
    mcps: dictionary(),
    agents: [],
    todos: [],
    taskIds: dictionary(),
    compactions: 0,
    lastCompactionId: null,
    perf: emptyRequestPerf(),
  };
}

const isStr = (value: unknown): value is string => typeof value === 'string';

function fitsLabel(value: unknown, max: number): value is string {
  return isStr(value) && value === sanitizeTerminalLabel(value) && truncateText(value, max) === value;
}

const isLabel = (value: unknown): value is string => fitsLabel(value, MAX_LABEL_LEN);

function isPendingCall(value: unknown): value is PendingCall {
  if (value === 'todo') return true;
  return (
    isRecord(value) &&
    fitsLabel(value.name, value.mcp === null ? MAX_LABEL_LEN : 2 * MAX_LABEL_LEN + 1) &&
    fitsLabel(value.target, MAX_TARGET_LEN) &&
    isFiniteNum(value.startMs) &&
    (value.mcp === null || isLabel(value.mcp))
  );
}

function isCounter(value: unknown): value is Counter {
  return isRecord(value) && isFiniteNum(value.count) && isFiniteNum(value.errors) && isFiniteNum(value.lastMs);
}

function isMcpCounter(value: unknown): value is McpCounter {
  return isRecord(value) && isCounter(value) && typeof value.lastError === 'boolean';
}

function isAgent(value: unknown): value is MutableAgent {
  return (
    isRecord(value) &&
    isStr(value.id) &&
    isLabel(value.type) &&
    isLabel(value.description) &&
    isLabel(value.model) &&
    AGENT_STATUSES.includes(value.status) &&
    typeof value.background === 'boolean' &&
    isFiniteNum(value.startMs) &&
    (value.endMs === null || isFiniteNum(value.endMs))
  );
}

function isTodo(value: unknown): value is TodoItem {
  return isRecord(value) && fitsLabel(value.content, MAX_TODO_LEN) && TODO_STATUSES.includes(value.status);
}

/** Parses a cached state from disk; any field of the wrong shape rejects it, so the transcript is rescanned. */
export function parseParserState(raw: unknown): ParserState | null {
  if (!isRecord(raw) || raw.v !== PARSER_STATE_VERSION) return null;
  const { pending, tools, skills, typedSkills, mcps, agents, todos, taskIds, compactions, lastCompactionId } = raw;
  const perf = parseRequestPerf(raw.perf);
  if (
    perf === null ||
    !isRecordOf(pending, isPendingCall) ||
    !isRecordOf(tools, isCounter) ||
    !Object.keys(tools).every(isLabel) ||
    !isRecordOf(skills, isCounter) ||
    !Object.keys(skills).every(isLabel) ||
    !isArrayOf(typedSkills, isLabel) ||
    !isRecordOf(mcps, isMcpCounter) ||
    !Object.keys(mcps).every(isLabel) ||
    !isArrayOf(agents, isAgent) ||
    !isArrayOf(todos, isTodo) ||
    !isRecordOf(taskIds, isFiniteNum) ||
    !isFiniteNum(compactions) ||
    !(lastCompactionId === null || isStr(lastCompactionId))
  ) {
    return null;
  }
  const v = PARSER_STATE_VERSION;
  return {
    v,
    pending: dictionary(pending),
    tools: dictionary(tools),
    skills: dictionary(skills),
    typedSkills,
    mcps: dictionary(mcps),
    agents,
    todos,
    taskIds: dictionary(taskIds),
    compactions,
    lastCompactionId,
    perf,
  };
}
