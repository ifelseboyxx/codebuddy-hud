export declare function parseStdin(text: string): StdinData;

export declare const LINE_IDS: readonly ["identity", "usage", "activity", "tools", "skills", "mcps", "agents", "todos"];

export type LineId = (typeof LINE_IDS)[number];

export declare const SEGMENT_IDS: readonly ["model", "git", "duration", "badges", "cost", "perf", "context", "quota"];

export type SegmentId = (typeof SEGMENT_IDS)[number];

export type Segments = Readonly<Record<SegmentId, boolean>>;

export declare const PRESET_IDS: readonly ["full", "minimal", "zen"];

export type PresetId = (typeof PRESET_IDS)[number];

export declare const MAX_LINES = 3;

export interface HudConfig {
	readonly preset: PresetId;
	readonly lines: readonly LineId[];
	readonly segments: Segments;
	readonly maxAgentChips: number;
}

export declare const DEFAULT_TERM_WIDTH = 120;

export declare const NARROW_WIDTH = 100;

export interface PresetSpec {
	readonly lines: readonly LineId[];
	readonly segments: Segments;
}

export declare const PRESETS: Readonly<Record<PresetId, PresetSpec>>;

export declare function defaultConfig(preset?: PresetId): HudConfig;

export declare function isLineId(value: unknown): value is LineId;

export declare function isSegmentId(value: unknown): value is SegmentId;

export declare function isPresetId(value: unknown): value is PresetId;

export declare function resolveConfig(raw: unknown): HudConfig;

export interface ContextUsage {
	readonly input_tokens?: number;
	readonly output_tokens?: number;
	readonly cache_creation_input_tokens?: number;
	readonly cache_read_input_tokens?: number;
}

export interface TeamInfo {
	readonly name: string;
	readonly active_members: number;
	readonly total_members: number;
}

export interface StdinData {
	readonly session_id?: string;
	readonly session_name?: string;
	readonly transcript_path?: string;
	readonly cwd?: string;
	readonly version?: string;
	readonly permission_mode?: string;
	readonly workspace?: {
		readonly current_dir?: string;
		readonly project_dir?: string;
	} | null;
	readonly model?: {
		readonly id?: string;
		readonly display_name?: string;
	} | null;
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

export type ColorDepth = "none" | "ansi256" | "truecolor";

export type ToolStatus = "running" | "completed" | "error";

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

export type TodoStatus = "pending" | "in_progress" | "completed";

export interface TodoItem {
	readonly content: string;
	readonly status: TodoStatus;
}

export interface ModelQuota {
	readonly model: string;
	readonly usedPct: number;
	readonly resetsAtSec: number | null;
}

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

export interface FormatOptions {
	readonly colorDepth: ColorDepth;
}

export declare function formatHud(input: HudRenderInput, options?: FormatOptions): string[];
