import { asRecord, dictionary, isFiniteNum, isRecord, nonEmptyStr } from '../domain/guards.ts';
import { sanitizeTerminalLabel, truncateText } from '../domain/text.ts';
import type { CountEntry, RunningTool, TodoItem, TodoStatus, TranscriptActivity } from '../domain/types.ts';
import {
  type Counter,
  type MutableAgent,
  type ParserState,
  MAX_LABEL_LEN,
  MAX_TARGET_LEN,
  MAX_TODO_LEN,
} from './parser-state.ts';
import { addStageCredit, cacheAnomalyDropPp, recordUsage, resetRequestBaseline } from './request-perf.ts';

const MAX_PENDING = 64;
const MAX_NAMES = 64;
const MAX_AGENTS = 20;
const MAX_TODOS = 100;
const MCP_TOOL_RE = /^mcp__(.+?)__(.+)$/;
// In `ptc` mode the model calls one REPL container; the tools it runs are logged separately.
const REPL_CONTAINER = 'REPL';
// Deferred tools (MCP among them) run through this wrapper, which names the real tool and its params.
const DEFERRED_WRAPPER = 'DeferExecuteTool';
// The host's own default when an Agent call names no subagent_type.
const DEFAULT_AGENT_TYPE = 'general-purpose';
const TODO_TOOLS: ReadonlySet<string> = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate']);

type Entry = Record<string, unknown>;

/** One tool invocation, normalized from a top-level `function_call` (`cli`) or a REPL `ptc-execution` (`ptc`). */
interface ToolCallStart {
  readonly id: string;
  readonly name: string;
  readonly input: Entry;
}

interface ToolCallEnd {
  readonly id: string;
  readonly failed: boolean;
  /** `providerData.toolResult` in `cli`, `data.output.value` in `ptc`; both may carry `rawResponse`. */
  readonly detail: Entry;
}

function label(value: unknown, max: number = MAX_LABEL_LEN): string {
  return typeof value === 'string' ? truncateText(sanitizeTerminalLabel(value), max) : '';
}

function baseName(filePath: string): string {
  return filePath.split(/[\\/]/).filter(Boolean).pop() ?? filePath;
}

function toolTarget(name: string, input: Entry): string {
  switch (name) {
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return label(baseName(nonEmptyStr(input.file_path) ?? nonEmptyStr(input.notebook_path) ?? ''), MAX_TARGET_LEN);
    case 'Grep':
    case 'Glob':
      return label(input.pattern, MAX_TARGET_LEN);
    case 'Bash':
      return label(input.command, MAX_TARGET_LEN);
    case 'WebFetch': {
      const url = nonEmptyStr(input.url);
      if (url === undefined) return '';
      try {
        return label(new URL(url).hostname, MAX_TARGET_LEN);
      } catch {
        return '';
      }
    }
    case 'WebSearch':
      return label(input.query, MAX_TARGET_LEN);
    default:
      return '';
  }
}

function capRecord<T extends { lastMs: number }>(record: Record<string, T>, max: number): void {
  const keys = Object.keys(record);
  if (keys.length <= max) return;
  keys.sort((a, b) => (record[a]?.lastMs ?? 0) - (record[b]?.lastMs ?? 0));
  for (const key of keys.slice(0, keys.length - max)) delete record[key];
}

function bump<T extends Counter>(record: Record<string, T>, key: string, atMs: number, init: () => T): T {
  const entry = record[key] ?? init();
  entry.count += 1;
  entry.lastMs = atMs;
  record[key] = entry;
  capRecord(record, MAX_NAMES);
  return entry;
}

function newCounter(atMs: number): Counter {
  return { count: 0, errors: 0, lastMs: atMs };
}

function todoStatus(raw: unknown): TodoStatus | null {
  switch (raw) {
    case 'pending':
      return 'pending';
    case 'in_progress':
      return 'in_progress';
    case 'completed':
      return 'completed';
    default:
      return null;
  }
}

function parseTimeMs(raw: unknown, fallbackMs: number): number {
  if (isFiniteNum(raw) && raw > 0) return raw;
  const ms = typeof raw === 'string' ? Date.parse(raw) : Number.NaN;
  return Number.isFinite(ms) ? ms : fallbackMs;
}

function parseArguments(raw: unknown): Entry {
  if (typeof raw !== 'string') return asRecord(raw) ?? {};
  try {
    return asRecord(JSON.parse(raw)) ?? {};
  } catch {
    return {};
  }
}

function compaction(state: ParserState, provider: Entry): void {
  const id = nonEmptyStr(provider.compactionId) ?? null;
  if (id !== null && id === state.lastCompactionId) return;
  state.lastCompactionId = id;
  state.compactions += 1;
  resetRequestBaseline(state.perf);
}

function userMessage(state: ParserState, entry: Entry, atMs: number): void {
  if (entry.role !== 'user') return;
  const provider = asRecord(entry.providerData) ?? {};
  if (provider.isCompacted === true) {
    compaction(state, provider);
    return;
  }
  // A fresh prompt means anything still "running" in the main thread was abandoned.
  state.pending = dictionary();
  state.typedSkills = [];
  const selected: readonly unknown[] = Array.isArray(provider.selectedSkillCalls) ? provider.selectedSkillCalls : [];
  for (const call of selected) {
    const skill = label(asRecord(call)?.skill);
    if (skill.length === 0) continue;
    bump(state.skills, skill, atMs, () => newCounter(atMs));
    state.typedSkills.push(skill);
  }
}

function agentStart(state: ParserState, start: ToolCallStart, atMs: number): void {
  const { input } = start;
  state.agents.push({
    id: start.id,
    type: label(input.subagent_type) || DEFAULT_AGENT_TYPE,
    description: label(input.description),
    model: label(input.model),
    status: 'running',
    background: input.run_in_background === true,
    startMs: atMs,
    endMs: null,
  });
  if (state.agents.length > MAX_AGENTS) state.agents.splice(0, state.agents.length - MAX_AGENTS);
}

function agentEnd(agent: MutableAgent, end: ToolCallEnd, atMs: number): void {
  const descriptor = asRecord(asRecord(end.detail.subAgent)?.descriptor);
  const role = label(descriptor?.role);
  if (role.length > 0) agent.type = role;
  agent.status = end.failed || descriptor?.status === 'failed' ? 'error' : 'completed';
  agent.endMs = atMs;
}

function todoFromTask(raw: unknown): TodoItem | null {
  const task = asRecord(raw);
  const content = label(task?.subject, MAX_TODO_LEN) || label(task?.content, MAX_TODO_LEN);
  const status = todoStatus(task?.status);
  return content.length > 0 && status !== null ? { content, status } : null;
}

function replaceTodos(state: ParserState, list: readonly unknown[]): void {
  state.todos = [];
  state.taskIds = dictionary();
  for (const raw of list.slice(0, MAX_TODOS)) {
    const todo = todoFromTask(raw);
    if (todo === null) continue;
    const id = nonEmptyStr(asRecord(raw)?.id);
    if (id !== undefined) state.taskIds[id] = state.todos.length;
    state.todos.push(todo);
  }
}

function todoResult(state: ParserState, end: ToolCallEnd): void {
  const response = asRecord(end.detail.rawResponse);
  if (Array.isArray(response?.todos)) {
    replaceTodos(state, response.todos);
    return;
  }
  const todo = todoFromTask(response?.task);
  const id = nonEmptyStr(asRecord(response?.task)?.id);
  if (todo === null || id === undefined) return;
  const index = state.taskIds[id];
  if (index !== undefined && state.todos[index] !== undefined) {
    state.todos[index] = todo;
  } else if (state.todos.length < MAX_TODOS) {
    state.taskIds[id] = state.todos.length;
    state.todos.push(todo);
  }
}

function unwrapDeferred(start: ToolCallStart): ToolCallStart {
  const name = start.name === DEFERRED_WRAPPER ? nonEmptyStr(start.input.toolName) : undefined;
  return name === undefined ? start : { id: start.id, name, input: asRecord(start.input.params) ?? {} };
}

function toolStart(state: ParserState, call: ToolCallStart, atMs: number): void {
  const start = unwrapDeferred(call);
  const { id, name, input } = start;
  if (name === REPL_CONTAINER) return;
  if (name === 'Agent') {
    agentStart(state, start, atMs);
    return;
  }
  if (name === 'Skill') {
    const skill = label(input.skill);
    const typed = state.typedSkills.indexOf(skill);
    if (typed >= 0) state.typedSkills.splice(typed, 1);
    else if (skill.length > 0) bump(state.skills, skill, atMs, () => newCounter(atMs));
    return;
  }
  if (TODO_TOOLS.has(name)) {
    if (name === 'TodoWrite' && Array.isArray(input.todos)) replaceTodos(state, input.todos);
    state.pending[id] = 'todo';
  } else {
    const mcp = MCP_TOOL_RE.exec(name);
    const server = mcp ? label(mcp[1]) : null;
    const displayName = mcp ? `${server}:${label(mcp[2])}` : label(name);
    state.pending[id] = { name: displayName, target: toolTarget(name, input), startMs: atMs, mcp: server };
  }
  const ids = Object.keys(state.pending);
  for (const stale of ids.slice(0, Math.max(0, ids.length - MAX_PENDING))) delete state.pending[stale];
}

// Results carry no reliable tool name (a deferred call reports its wrapper), so they are matched by call id.
function toolEnd(state: ParserState, end: ToolCallEnd, atMs: number): void {
  const pending = state.pending[end.id];
  if (pending === undefined) {
    const agent = state.agents.find((a) => a.id === end.id);
    if (agent !== undefined) agentEnd(agent, end, atMs);
    return;
  }
  delete state.pending[end.id];
  if (pending === 'todo') {
    if (!end.failed) todoResult(state, end);
    return;
  }
  if (pending.mcp !== null) {
    const server = bump(state.mcps, pending.mcp, atMs, () => ({ ...newCounter(atMs), lastError: false }));
    server.lastError = end.failed;
    if (end.failed) server.errors += 1;
    return;
  }
  const counter = bump(state.tools, pending.name, atMs, () => newCounter(atMs));
  if (end.failed) counter.errors += 1;
}

function cliStart(entry: Entry): ToolCallStart | null {
  const id = nonEmptyStr(entry.callId);
  const name = nonEmptyStr(entry.name);
  return id !== undefined && name !== undefined ? { id, name, input: parseArguments(entry.arguments) } : null;
}

// A tool can finish `completed` yet report its own failure (a non-zero Bash exit) in `rawResponse.is_error`.
function cliEnd(entry: Entry): ToolCallEnd | null {
  const id = nonEmptyStr(entry.callId);
  if (id === undefined) return null;
  const detail = asRecord(asRecord(entry.providerData)?.toolResult) ?? {};
  const failed = entry.status !== 'completed' || asRecord(detail.rawResponse)?.is_error === true;
  return { id, failed, detail };
}

function ptcExecution(state: ParserState, entry: Entry, atMs: number): void {
  const data = asRecord(entry.data);
  const id = nonEmptyStr(data?.callId);
  if (data === undefined || id === undefined) return;
  if (entry.event === 'tool/call') {
    const name = nonEmptyStr(data.name);
    if (name !== undefined) toolStart(state, { id, name, input: asRecord(asRecord(data.input)?.value) ?? {} }, atMs);
  } else if (entry.event === 'tool/result') {
    const detail = asRecord(asRecord(data.output)?.value) ?? {};
    toolEnd(state, { id, failed: data.status !== 'succeeded', detail }, atMs);
  }
}

type EntryHandler = (state: ParserState, entry: Entry, atMs: number) => void;

/** Transcript entry `type` -> fold. Types not listed (reasoning, session-meta, summaries, snapshots) only feed usage. */
const ENTRY_HANDLERS: Readonly<Record<string, EntryHandler>> = {
  message: userMessage,
  function_call: (state, entry, atMs) => {
    const start = cliStart(entry);
    if (start !== null) toolStart(state, start, atMs);
  },
  function_call_result: (state, entry, atMs) => {
    const end = cliEnd(entry);
    if (end !== null) toolEnd(state, end, atMs);
  },
  'ptc-execution': ptcExecution,
  'credit-usage': (state, entry) => addStageCredit(state.perf, asRecord(entry.providerData)?.credit),
};

/** Folds transcript JSONL lines into `ParserState`. Mutates `state` in place. */
export class TranscriptParser {
  readonly state: ParserState;
  private readonly nowMs: number;

  constructor(state: ParserState, nowMs: number) {
    this.state = state;
    this.nowMs = nowMs;
  }

  line(raw: string): void {
    if (raw.trim().length === 0) return;
    let entry: unknown;
    try {
      entry = JSON.parse(raw);
    } catch {
      return;
    }
    if (!isRecord(entry) || typeof entry.type !== 'string') return;
    const atMs = parseTimeMs(entry.timestamp, this.nowMs);
    const provider = asRecord(entry.providerData);
    if (provider !== undefined) recordUsage(this.state.perf, provider, atMs);
    if (Object.hasOwn(ENTRY_HANDLERS, entry.type)) ENTRY_HANDLERS[entry.type]?.(this.state, entry, atMs);
  }
}

function toCountEntries(record: Record<string, Counter>): CountEntry[] {
  return Object.entries(record)
    .map(([name, c]) => ({ name, count: c.count, errors: c.errors, lastMs: c.lastMs }))
    .sort((a, b) => b.lastMs - a.lastMs);
}

/** Read-only projection of parser state for the render layer. */
export function toActivity(state: ParserState): TranscriptActivity {
  const running: RunningTool[] = [];
  const runningByServer = new Map<string, number>();
  for (const [id, tool] of Object.entries(state.pending)) {
    if (tool === 'todo') continue;
    if (tool.mcp !== null) runningByServer.set(tool.mcp, (runningByServer.get(tool.mcp) ?? 0) + 1);
    else running.push({ id, name: tool.name, target: tool.target, startMs: tool.startMs });
  }
  const mcpNames = new Set([...Object.keys(state.mcps), ...runningByServer.keys()]);
  const mcps = [...mcpNames]
    .map((name) => {
      const c = state.mcps[name];
      return {
        name,
        calls: c?.count ?? 0,
        running: runningByServer.get(name) ?? 0,
        lastError: c?.lastError ?? false,
        lastMs: c?.lastMs ?? Number.MAX_SAFE_INTEGER,
      };
    })
    .sort((a, b) => b.lastMs - a.lastMs);

  return {
    running: running.sort((a, b) => b.startMs - a.startMs),
    completed: toCountEntries(state.tools),
    skills: toCountEntries(state.skills),
    mcps,
    agents: state.agents.map((a) => ({ ...a })),
    todos: state.todos,
    contextTokens: state.perf.contextTokens,
    cacheHitPct: state.perf.cacheHitPct,
    cacheDropPp: cacheAnomalyDropPp(state.perf),
    ttftMs: state.perf.ttftMs,
    compactions: state.compactions,
    decodeTokensPerSec: state.perf.decodeTokensPerSec,
    credits: state.perf.credits,
    modelQuota: state.perf.modelQuota,
  };
}
