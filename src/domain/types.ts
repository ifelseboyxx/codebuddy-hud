import type { HudConfig } from './config.ts';

export interface ContextUsage {
  readonly input_tokens?: number;
  readonly output_tokens?: number;
  readonly cache_creation_input_tokens?: number;
  readonly cache_read_input_tokens?: number;
}

/** Agent team the session belongs to; the host omits the field outside a team. */
export interface TeamInfo {
  readonly name: string;
  readonly active_members: number;
  readonly total_members: number;
}

/** CodeBuddy Code statusLine stdin payload (only the fields the HUD reads). */
export interface StdinData {
  readonly session_id?: string;
  readonly session_name?: string;
  readonly transcript_path?: string;
  readonly cwd?: string;
  readonly version?: string;
  readonly permission_mode?: string;
  readonly workspace?: { readonly current_dir?: string; readonly project_dir?: string } | null;
  readonly model?: { readonly id?: string; readonly display_name?: string } | null;
  readonly context_window?: {
    readonly context_window_size?: number | null;
    readonly current_usage?: ContextUsage | null;
    readonly used_percentage?: number | null;
    readonly remaining_percentage?: number | null;
  } | null;
  readonly cost?: {
    readonly total_duration_ms?: number | null;
    readonly total_api_duration_ms?: number | null;
    readonly total_lines_added?: number | null;
    readonly total_lines_removed?: number | null;
  } | null;
  readonly team?: TeamInfo | null;
  readonly exceeds_200k_tokens?: boolean;
}

/** How many colors the terminal shows: none, the xterm 256-color palette, or 24-bit truecolor. */
export type ColorDepth = 'none' | 'ansi256' | 'truecolor';

export type ToolStatus = 'running' | 'completed' | 'error';

export interface RunningTool {
  readonly id: string;
  readonly name: string;
  readonly target: string;
  readonly startMs: number;
}

export interface CountEntry {
  readonly name: string;
  readonly count: number;
  readonly errors: number;
  readonly lastMs: number;
}

export interface McpServerEntry {
  readonly name: string;
  readonly calls: number;
  readonly running: number;
  readonly lastError: boolean;
  readonly lastMs: number;
}

export interface AgentEntry {
  readonly id: string;
  readonly type: string;
  readonly description: string;
  readonly model: string;
  readonly status: ToolStatus;
  readonly background: boolean;
  readonly startMs: number;
  readonly endMs: number | null;
}

export type TodoStatus = 'pending' | 'in_progress' | 'completed';

export interface TodoItem {
  readonly content: string;
  readonly status: TodoStatus;
}

/** Per-model usage quota from the latest request that reported one. */
export interface ModelQuota {
  readonly model: string;
  readonly usedPct: number;
  readonly resetsAtSec: number | null;
}

/** Everything the transcript scan contributes to the HUD. */
export interface TranscriptActivity {
  readonly running: readonly RunningTool[];
  readonly completed: readonly CountEntry[];
  readonly skills: readonly CountEntry[];
  readonly mcps: readonly McpServerEntry[];
  readonly agents: readonly AgentEntry[];
  readonly todos: readonly TodoItem[];
  readonly contextTokens: number | null;
  readonly cacheHitPct: number | null;
  /** Prompt-cache hit drop (percentage points) versus the previous request, when anomalous. */
  readonly cacheDropPp: number | null;
  /** Time to first token of the latest main-thread request. */
  readonly ttftMs: number | null;
  readonly compactions: number;
  /** Decode speed of the latest main-thread response (output incl. thinking, first token to last token). */
  readonly decodeTokensPerSec: number | null;
  /** Session credits: main-thread requests plus sub-agent stages; `null` until a request reports any. */
  readonly credits: number | null;
  readonly modelQuota: ModelQuota | null;
}

export interface GitStatusInfo {
  readonly branch: string;
  readonly dirty: boolean;
  readonly changedFiles: number;
  readonly staged: number;
  readonly modified: number;
  readonly deleted: number;
  readonly renamed: number;
  readonly untracked: number;
  readonly conflicted: number;
  readonly stash: number;
  readonly ahead: number;
  readonly behind: number;
  readonly diffAdded: number;
  readonly diffDeleted: number;
}

/** Everything one render pass reads; built by the collectors, consumed by the pure render layer. */
export interface HudRenderInput {
  readonly data: StdinData;
  readonly config: HudConfig;
  readonly activity: TranscriptActivity | null;
  readonly git: GitStatusInfo | null;
  /** Raw reasoning effort from the host settings; the host reports it nowhere else. */
  readonly effort: string | null;
  readonly termWidth: number;
  readonly nowMs: number;
}
