# Host Contracts

CodeBuddy Code interfaces `codebuddy-hud` depends on. Each one is read defensively: missing or malformed fields degrade the affected segment instead of failing the render.

Verified against CodeBuddy Code `2.191.3` (macOS arm64) by reading the shipped bundle and by live probes (a PTY-driven interactive session with a probe `statusLine`, headless `-p` sessions in both tool modes, and a plugin installed into an isolated `CODEBUDDY_CONFIG_DIR`). The embedded `statusline` doc page says only the first stdout line is used; the implementation keeps up to three, and the implementation wins. Items marked **unverified** were read from the bundle or inferred, not observed.

## Config Dir

`CODEBUDDY_CONFIG_DIR`, else `~/.codebuddy`. The HUD reads `settings.json` and `projects/**` there and writes only `settings.json` through `wire`. An isolated `CODEBUDDY_CONFIG_DIR` still authenticates, so tests and smoke runs never need the real home. Interactive sessions add their working directory to `trustedDirectories` in the active config dir's `settings.json`, so live probes belong under an isolated `CODEBUDDY_CONFIG_DIR` and a throwaway directory.

## `statusLine` Command

- **Configuration**: `settings.json` → `"statusLine": { "type": "command", "command": "'<node>' '<plugin root>/dist/hud.mjs'" }`, or `"\"<node>\" \"<plugin root>\\dist\\hud.mjs\""` on Windows, where the host's statusline doc names `cmd.exe` as the default shell and single quotes are literal (**unverified** on a live Windows host). Plugin manifests have no `statusLine` field, so `wire` writes it. User scope is `~/.codebuddy/settings.json`; project (`.codebuddy/settings.json`) and local (`.codebuddy/settings.local.json`) scopes in the working directory take precedence. `wire` only touches user scope, and `status` reports a project or local `statusLine` as an override.
- **Invocation**: spawned with `shell: true` in the working directory, stdin is one pretty-printed JSON object, 5 s timeout, stdout capped at 10 KiB. `~/` and `./` command prefixes are expanded by the host.
- **Triggers**: debounced 300 ms after session change, each turn result, permission-mode change, settings change, cost change, or runtime model change. There is no timer: an idle session is not re-rendered, and neither is a running turn, however long. Live probes in both tool modes rendered only at session start and at the turn result, and a real 18-minute `ptc` turn kept the status line from its start until it ended.
- **Output**: `stdout.trim().split('\n').flatMap(line => line.trim() || []).slice(0, 3)`. So:
  - **At most 3 rows** are shown; the rest are dropped silently.
  - **Every row is trimmed**: leading indentation is lost, and blank rows are removed.
  - ANSI SGR colors are honored. A non-zero exit hides the status line.
- **Placement**: below the prompt box and above CodeBuddy's own footer. The footer already shows model, effort, permission mode, git branch, remaining context and tokens; users hide duplicates with `settings.json` → `tui.statusLine` (an array of `model`, `reasoning`, `agents`, `shortcuts`, `permission`, `thinking`, `shells`, `git-branch`, `context-remaining`, `tokens`; `[]` hides all).
- **Width**: stdin and stdout are pipes and no `COLUMNS` or `LINES` is set, but the child still has the host's controlling terminal: opening `/dev/tty` succeeds and reports the live width in under 1 ms (measured at 80 columns in a PTY). The HUD uses `CODEBUDDY_HUD_WIDTH`, then the `/dev/tty` width, then `COLUMNS`, then 120 columns.
- **Overflow**: rows are drawn flush left at column 0 with no host padding. A row wider than the terminal wraps instead of being truncated, and the wrapped part takes a visual row, pushing the last row off screen (measured at 80 columns). The HUD therefore packs every row to the full width.
- **Env**: `CODEBUDDY_PROJECT_DIR`, `CODEBUDDY_SESSION_ID`, `CODEBUDDY_CURRENT_MODEL_ID` are set. No effort variable is set.

### Stdin Fields

| Field | Notes | Used for |
| :--- | :--- | :--- |
| `hook_event_name` | always `"Status"` | ignored |
| `session_id`, `session_name` | `"unknown"` before a session exists | Frame metadata |
| `transcript_path` | `<config>/projects/<slug>/<session_id>.jsonl` | Activity, credits, perf, quota |
| `cwd`, `workspace.current_dir`, `workspace.project_dir`, `workspace.added_dirs` | `project_dir` is the nearest ancestor with `package.json` or `.git` | folder, Git cwd, Frame key |
| `permission_mode` | `default`, `acceptEdits`, `plan`, `bypassPermissions`, `dontAsk`, `auto` | parsed, not rendered |
| `model.id`, `model.display_name` | e.g. `hy4flash-free` / `Hy4 flash` | model segment |
| `version` | host version | parsed, not rendered |
| `cost.total_cost_usd` | **hard-coded `0`** by the host | never rendered |
| `cost.total_duration_ms`, `total_api_duration_ms`, `total_lines_added`, `total_lines_removed` | host-reported | duration |
| `context_window.context_window_size` | budget for the session model (e.g. `960000`) | context bar capacity |
| `context_window.current_usage.{input_tokens,output_tokens,cache_creation_input_tokens,cache_read_input_tokens}` | latest request; absent before the first request | context fill, `Cache%` |
| `context_window.used_percentage`, `remaining_percentage` | `null` before the first request | context bar |
| `context_window.total_input_tokens`, `total_output_tokens` | cumulative, not context fill | parsed, not rendered |
| `exceeds_200k_tokens` | boolean | parsed, not rendered |
| `team.{name,active_members,total_members}` | only inside an agent team | team badge |
| `vim.enabled` | only when vim mode is on | ignored |

**Absent compared with the claude-hud host contract**: `rate_limits` (no 5h/7d windows) and `effort`.

`current_usage` is normalized by the host from the latest request's `rawUsage` (bundle): `input_tokens` excludes cache reads and creation, and `cache_read_input_tokens` takes the first of `cache_read_input_tokens`, `cacheReadInputTokens`, `inputTokensDetails`, `prompt_tokens_details.cached_tokens` and `prompt_cache_hit_tokens`. So `input + creation + read` is the context fill, as with claude-hud.

`cost.*` and the `context_window` usage fields are refreshed at each turn result. A render inside a turn (observed once, trigger unknown) carries the values from the turn's start: in a session's first turn, `used_percentage: null`, `total_input_tokens: 0` and the `total_duration_ms` of the first render.

## Effort

Not in stdin, env or transcript. The HUD reads `reasoningEffort` from `<config>/settings.json` (levels `minimal`, `low`, `medium`, `high`, `xhigh`, `max`). A per-process `--effort` flag or an in-session change is invisible to the HUD.

## Session Transcript (JSONL)

Read-only and incremental. Only `.jsonl` paths whose real path resolves inside the config dir are scanned (stdin points into `<config>/projects/`). Every entry carries `type` and `timestamp` (epoch ms). Shapes are OpenAI Responses-like, not Claude's `message.content[]` shape.

| `type` | Shape | Used for |
| :--- | :--- | :--- |
| `session-meta` | `meta["codebuddy.ai/toolMode"]` (`cli`, `ptc`, ...), or `contextWindow.{id,messageId}` | ignored; `/compact` writes no new `contextWindow` entry |
| `message`, `role: "user"` | `content[].type == "input_text"`; an interactively typed slash skill appears as `<command-name>/x</command-name>` text and as `providerData.selectedSkillCalls[].{skill,description,path}`, and the model then loads it with a `Skill` call (observed), which the HUD does not count a second time. In `-p` mode `/x` is plain text and only the `Skill` call appears | prompt boundary, user-typed skills |
| `message`, `role: "user"`, `providerData.isCompacted: true` | the compaction summary, with `compactionId`, `compactionSeq`, `compactionKind` (`manual`), `compactionTrigger`, `contextTokens` (the size before compaction); the preceding `/compact` prompt carries `isManualCompactCommand: true` | compaction badge, deduplicated by `compactionId` |
| `message`, `role: "assistant"` | `content[].type == "output_text"`, `providerData` (see below) | per-request usage |
| `reasoning` | `rawContent[].type == "reasoning_text"` | per-request usage |
| `function_call` | `name`, `callId`, `arguments` (JSON string), `providerData` | tool start |
| `function_call_result` | `name`, `callId`, `status` (`completed`, `incomplete`), `output`, `providerData.toolResult` | tool end; a Bash command that exits non-zero still has `status: "completed"`, with `providerData.toolResult.rawResponse.is_error: true` |
| `ptc-execution` | `event: "tool/call"` with `data.{callId,name,input.value}`, or `event: "tool/result"` with `data.{callId,status,output.value}` (`status` is `succeeded` or `failed`); `replOrigin.containerToolCallId` | tools run inside the `ptc` REPL container |
| `credit-usage` | `providerData.{credit,source: "sub_agent",stageId,memberName}`, one per billed subagent stage | session **Credits** |
| `turn-metrics` | `durationMs`, `tokenDelta` | turn boundary |
| `summary`, `ai-title`, `file-history-snapshot`, `todo` | session bookkeeping | ignored, except as noted |

### Per-Request Usage

Requests are keyed by `providerData.messageId`; the first entry of a request that carries `providerData.rawUsage` holds its usage. Sub-agent entries carry `providerData.isSubAgent: true` and live in their own file.

| Field | Used for |
| :--- | :--- |
| `rawUsage.prompt_tokens`, `completion_tokens` | context fallback |
| `rawUsage.prompt_tokens_details.cached_tokens` (also `prompt_cache_hit_tokens`) | `Cache%`, cache anomaly |
| `rawUsage.model_calls[].time_to_first_token_ms`, `duration_ms`, `output_tokens` (last successful attempt) | `TTFT`; decode `token/s` = `output_tokens / (duration_ms - time_to_first_token_ms)` |
| `rawUsage.credit` | session **Credits** (summed per request) |
| `rawUsage.quota` | often `null`; for quota-limited models `{ "model", "percent", "reset_at" (epoch seconds, string), "shared_models" }` → per-model quota segment. `percent` is read as used percent on a 0..100 scale; only `0` and `3` were observed, so the scale is **unverified** |
| `requestModelId`, `model` | cache anomaly same-model check |

The host sums Credits the same way (bundle): `credit-usage` entries by stage, plus `rawUsage.credit` by message id, skipping non-positive values.

### Tool Modes

- **`cli`** (the default in a fresh config dir): each tool is a top-level `function_call` / `function_call_result` pair by `callId`.
- **`ptc`** (the mode observed in the author's real sessions): the model calls one `REPL` `function_call`; the real tools (`Bash`, `Read`, `Skill`, ...) appear as `ptc-execution` `tool/call` / `tool/result` pairs keyed by `data.callId`. The `REPL` container itself is not shown as a tool. `--tool-mode ptc` needs `CODEBUDDY_CODE_MODE_ENABLED=1` on this deployment, and `hy4flash-free` is not offered the `REPL` tool, so the `ptc` fixture was recorded with `deepseek-v4.1-flash`.
- **Deferred tools**: MCP tools are not in the initial tool list. The model calls `ToolSearch`, then `DeferExecuteTool` with `arguments` `{"toolName": "mcp__...", "params": {...}}`; its result carries the same `callId`. The HUD counts it as the wrapped tool. Deferred calls inside the `ptc` REPL are **unverified**.

### Tool Names

| Name | Category |
| :--- | :--- |
| `Skill` (`input.skill`) | skills |
| `Agent` (`description`, `prompt`, optional `subagent_type` defaulting to `general-purpose`, `run_in_background`, `name`) | agents; the `cli` result carries `providerData.toolResult.subAgent.descriptor.{role,status,mode}`. The sub-agent's own transcript is `<session>/subagents/agent-<id>.jsonl` with a final `session-meta` carrying `meta.parentToolCallId`. Background agents are **unverified** |
| `TaskCreate`, `TaskUpdate` (result `rawResponse.task.{id,subject,activeForm,status}` and the full list `rawResponse.todos[].{id,content,activeForm,status}`, which is empty once every task is completed), `TodoWrite` (`input.todos`) | todos |
| `mcp__<server>__<tool>` (plugin servers: `mcp__plugin_<plugin>_<server>__<tool>`) | MCP servers |
| anything else | tools |

## Plugin Packaging

- `.codebuddy-plugin/plugin.json`: metadata plus the inline `mcpServers` entry. CodeBuddy also accepts `.claude-plugin/` and `.workbuddy-plugin/`; this repo uses `.codebuddy-plugin/` only.
- `.codebuddy-plugin/marketplace.json`: single-plugin marketplace with `source: "./"`. Installed with `codebuddy plugin marketplace add ifelseboyxx/codebuddy-hud` and `codebuddy plugin install terminal-hud@codebuddy-hud`. A local `marketplace add ./` copies the whole directory into the plugin cache.
- `codebuddy plugin validate <path>`: given the plugin directory it validates only `marketplace.json`, so each manifest is passed by path. It exits 0 even on failure; on success it prints a summary, then a JSON report `{path, valid, type, warnings?}`; on failure it prints `Validation failed` and no JSON. The marketplace entry without `version` draws the warning `plugins[0].version: Plugin version is recommended`, which `validate:plugin` accepts because `plugin.json` is the single version source.
- `codebuddy plugin list --json`: `[{id, version, scope, enabled, installPath}]`. `codebuddy mcp list` does not list plugin MCP servers.
- Install path is versioned: `<config>/plugins/cache/codebuddy-hud/terminal-hud/<version>/`, so `wire` must run again after `codebuddy plugin update`.
- `skills/hud/SKILL.md`: invoked as `/terminal-hud:hud`.

## MCP Server (`plugin.json` `mcpServers`)

- `"mcpServers": {"codebuddy-hud": {"command": "node", "args": ["${CODEBUDDY_PLUGIN_ROOT}/dist/mcp.mjs"]}}` inside `.codebuddy-plugin/plugin.json`. The plugin loader merges a root `mcp.json` / `.mcp.json` with the manifest's `mcpServers`, but the repo root is also the plugin root and CodeBuddy loads either file there as a project-scope server for anyone who opens the repo. That server never gets `CODEBUDDY_PLUGIN_ROOT`, fails to connect, and `codebuddy mcp` commands rewrite the file. The repo therefore ships no root MCP file (verified on CodeBuddy Code 2.191.3).
- Spawned with cwd = project dir and env `CODEBUDDY_PLUGIN_ROOT`, `CODEBUDDY_PLUGIN_DATA`, `CODEBUDDY_PROJECT_DIR` (plus `CLAUDE_*` aliases, which the HUD ignores).
- The model sees the tool as `mcp__plugin_terminal_hud_codebuddy_hud__hud_status`.
- stdio, newline-delimited JSON-RPC 2.0, protocol `2025-06-18`; `hud_status` accepts only an optional integer `width` from 40 to 240.
- The HUD limits each request to 1 MiB. An oversized frame returns one `-32700` error at the next newline or clean EOF.
- The HUD checks `CODEBUDDY_SESSION_ID` against stdin `session_id` when both are known. It does not require the host to provide the variable. A mismatch suppresses metrics, and a missing ID marks the project frame as unverified.
- A live call was observed in the `cli` fixture (through `DeferExecuteTool`), and `smoke:plugin` calls the tool over stdio from the installed plugin.
